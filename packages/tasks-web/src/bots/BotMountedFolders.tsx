import { useMemo, useState } from "react";
import { FolderIcon, FolderPlusIcon, PlusIcon, XIcon } from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { inferProjectTitleFromPath } from "@t3tools/client-runtime/state/projects";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { PROJECT_TRACKED_FOLDERS_MAX, type ProjectTrackedFolder } from "@t3tools/contracts/project";
import type { WorkspaceFolderState } from "@t3tools/contracts/workspaceFolders";
import { reportProjectFailure } from "../../../../apps/web/src/hooks/useProjectGroupUpdate.ts";
import { readLocalApi } from "../../../../apps/web/src/localApi.ts";
import { useProjects } from "../../../../apps/web/src/state/entities.ts";
import {
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../../../apps/web/src/state/environments.ts";
import {
  filesystemEnvironment,
  useFilesystemReadAccess,
} from "../../../../apps/web/src/state/filesystem.ts";
import { projectEnvironment } from "../../../../apps/web/src/state/projects.ts";
import { useEnvironmentQuery } from "../../../../apps/web/src/state/query.ts";
import { useEnvironmentScope } from "../../../../apps/web/src/state/session.ts";
import { useOrchestrationCommand } from "../../../../apps/web/src/state/use-orchestration-command.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { cn } from "../../../../apps/web/src/lib/utils.ts";

const NO_FOLDERS: ReadonlyArray<ProjectTrackedFolder> = [];

function normalizeFolderPath(value: string): string {
  const cleaned = value.trim().replaceAll("\\", "/").replace(/\/+$/g, "");
  return cleaned.length === 0 ? "/" : cleaned;
}

function compactFolderPath(value: string): string {
  return value.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
}

/** Counts user-mounted external folders (excluding auto-discovered sub-repositories). */
export function countExtraMountedFolders(
  trackedFolders: ReadonlyArray<ProjectTrackedFolder> | undefined,
): number {
  if (!trackedFolders || trackedFolders.length === 0) return 0;
  return trackedFolders.filter((folder) => folder.discovered !== true).length;
}

/**
 * Lets users mount and unmount additional folders (e.g. a knowledge base or sibling project)
 * alongside a Bot's primary workspace via Evie's native `project.trackedFolders`.
 */
export function BotMountedFolders({
  environmentId,
  projectId,
  workspaceRoot,
  isScratch,
  disabled = false,
  variant = "studio",
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly workspaceRoot: string | null;
  readonly isScratch: boolean;
  readonly disabled?: boolean;
  readonly variant?: "studio" | "cockpit";
}) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const access = useFilesystemReadAccess(environmentId);
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    reportFailure: false,
  });

  const environment = environments.find((entry) => entry.environmentId === environmentId);
  const isConnected = environment?.connection.phase === "connected";
  const project = useMemo(
    () =>
      projectId === null
        ? null
        : (projects.find(
            (entry) => entry.environmentId === environmentId && entry.id === projectId,
          ) ?? null),
    [projects, environmentId, projectId],
  );
  const resolvedRoot = workspaceRoot ?? project?.workspaceRoot ?? null;
  const listQuery = useEnvironmentQuery(
    access.canReadFiles && projectId !== null && !isScratch
      ? filesystemEnvironment.listFolders({ environmentId, input: { projectId } })
      : null,
  );
  const folders: ReadonlyArray<ProjectTrackedFolder & { readonly state?: WorkspaceFolderState }> =
    listQuery.data?.folders ?? project?.trackedFolders ?? NO_FOLDERS;
  const mountedFolders = useMemo(
    () => folders.filter((folder) => folder.discovered !== true),
    [folders],
  );

  const [saving, setSaving] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualPath, setManualPath] = useState("");

  const canPickLocalFolder =
    environmentId === primaryEnvironmentId &&
    typeof window !== "undefined" &&
    window.desktopBridge !== undefined;
  const atLimit = mountedFolders.length >= PROJECT_TRACKED_FOLDERS_MAX;
  const controlsDisabled =
    disabled || saving || !canOperate || !isConnected || projectId === null || isScratch;

  const trackFolderPath = async (rawPath: string) => {
    if (projectId === null || controlsDisabled) return;
    const trimmed = rawPath.trim();
    if (trimmed.length === 0) return;
    const normalized = normalizeFolderPath(trimmed);
    if (resolvedRoot && normalizeFolderPath(resolvedRoot) === normalized) {
      toastManager.add({
        type: "info",
        title: gt`That folder is already this bot's main workspace`,
      });
      return;
    }
    if (folders.some((folder) => normalizeFolderPath(folder.path) === normalized)) {
      toastManager.add({
        type: "info",
        title: gt`This folder is already mounted`,
      });
      return;
    }

    const folderName = inferProjectTitleFromPath(trimmed);
    setSaving(true);
    const result = await updateProject({
      environmentId,
      input: {
        projectId,
        trackFolders: [{ path: trimmed, name: folderName }],
      },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      reportProjectFailure(gt`Couldn't mount folder`, result, m);
      return;
    }
    listQuery.refresh();
    setManualPath("");
    setManualOpen(false);
    toastManager.add({
      type: "success",
      title: gt`Mounted folder: ${{ name: folderName }}`,
    });
  };

  const handleAddClick = async () => {
    if (controlsDisabled || atLimit) return;
    if (canPickLocalFolder) {
      const picked = await readLocalApi()?.dialogs.pickFolder();
      if (!picked) return;
      await trackFolderPath(picked);
      return;
    }
    setManualOpen((prev) => !prev);
  };

  const handleRemove = async (folder: ProjectTrackedFolder) => {
    if (projectId === null || controlsDisabled) return;
    setSaving(true);
    const result = await updateProject({
      environmentId,
      input: {
        projectId,
        untrackFolders: [folder.path],
      },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      reportProjectFailure(gt`Couldn't remove mounted folder`, result, m);
      return;
    }
    listQuery.refresh();
    toastManager.add({
      type: "info",
      title: gt`Removed folder: ${{ name: folder.name }}`,
    });
  };

  if (projectId === null) return null;

  return (
    <div
      data-testid={`bot-mounted-folders-${variant}`}
      className={cn(
        "flex flex-col gap-2",
        variant === "studio"
          ? "border-t border-border/50 px-3.5 py-3"
          : "border-t border-border/50 pt-2.5",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-muted-foreground">
            <span>{gt`Mounted folders`}</span>
            {mountedFolders.length > 0 ? (
              <span className="rounded-full bg-muted px-1.5 py-0.25 text-[11.5px] tabular-nums text-foreground/80">
                +{mountedFolders.length}
              </span>
            ) : null}
          </div>
        </div>
        {!isScratch ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={controlsDisabled || atLimit}
            data-testid="bot-mount-folder-button"
            onClick={() => void handleAddClick()}
            className="h-6 gap-1 px-2 text-[11.5px] text-muted-foreground hover:text-foreground"
          >
            <FolderPlusIcon className="size-3" />
            <span>{gt`Mount folder`}</span>
          </Button>
        ) : null}
      </div>

      {isScratch ? (
        <p className="text-[11.5px] leading-[1.45] text-muted-foreground">
          {gt`General sandbox doesn't support extra folders. Select a project or create a dedicated workspace first.`}
        </p>
      ) : mountedFolders.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {mountedFolders.map((folder) => {
            const missing = folder.state === "missing";
            return (
              <div
                key={folder.path}
                data-testid="bot-mounted-folder-chip"
                className={cn(
                  "inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-[11.5px]",
                  missing
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    : "border-border/60 bg-background text-foreground/90",
                )}
              >
                <FolderIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span className="min-w-0 truncate font-medium">
                        {folder.name}
                        <span className="ml-1 font-normal text-muted-foreground">
                          {compactFolderPath(folder.path)}
                        </span>
                      </span>
                    }
                  />
                  <TooltipPopup side="top">{folder.path}</TooltipPopup>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        disabled={controlsDisabled}
                        aria-label={gt`Unmount ${{ name: folder.name }}`}
                        onClick={() => void handleRemove(folder)}
                        className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
                      />
                    }
                  >
                    <XIcon aria-hidden className="size-2.5" />
                  </TooltipTrigger>
                  <TooltipPopup side="top">{gt`Remove folder`}</TooltipPopup>
                </Tooltip>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-[11.5px] leading-[1.45] text-muted-foreground">
          {gt`Mount extra folders (like a knowledge base) so this bot can read them alongside its primary workspace.`}
        </p>
      )}

      {manualOpen && !isScratch ? (
        <form
          className="flex items-center gap-1.5 pt-0.5"
          onSubmit={(event) => {
            event.preventDefault();
            void trackFolderPath(manualPath);
          }}
        >
          <Input
            size="compact"
            font="mono"
            value={manualPath}
            autoFocus
            spellCheck={false}
            placeholder={gt`/path/to/folder`}
            aria-label={gt`Folder path to mount`}
            disabled={controlsDisabled}
            onChange={(event) => setManualPath(event.target.value)}
            className="text-[13px] sm:text-[13px]"
          />
          <Button
            size="xs"
            type="submit"
            disabled={controlsDisabled || manualPath.trim().length === 0}
          >
            <PlusIcon className="size-3" />
            {gt`Add`}
          </Button>
          <Button
            size="xs"
            type="button"
            variant="ghost"
            onClick={() => {
              setManualOpen(false);
              setManualPath("");
            }}
          >
            {gt`Cancel`}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
