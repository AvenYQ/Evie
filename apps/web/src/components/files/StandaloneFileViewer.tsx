import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId, type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import type { EditorId } from "@t3tools/contracts/editor";
import { lazy, Suspense } from "react";

import { primaryServerKeybindingsAtom, serverEnvironment } from "~/state/server";

import { FileSurfaceLoading } from "./fileSurfaceChrome";

const FilePreviewPanel = lazy(() => import("./FilePreviewPanel"));

const NO_EDITORS: ReadonlyArray<EditorId> = [];
const STANDALONE_FILE_VIEWER_THREAD_ID = ThreadId.make("standalone-file-viewer");

export interface StandaloneFileTarget {
  /** A host path, or "" for the project folder. */
  readonly path: string;
  readonly line?: number | undefined;
  /** Grows with every open, so the same line can be revealed twice. */
  readonly requestId: number;
  readonly folderTrail?: string | undefined;
}

/**
 * Chat's file viewer outside a thread: read-only, files load through the environment and the
 * project folder. Links and folders inside it move this same viewer.
 */
export function StandaloneFileViewer(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly projectName: string;
  readonly projectId?: ProjectId | undefined;
  readonly target: StandaloneFileTarget;
  readonly onNavigate: (target: Omit<StandaloneFileTarget, "requestId">) => void;
}) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  // The editors of the computer the files are on.
  const availableEditors =
    useAtomValue(serverEnvironment.configValueAtom(props.environmentId))?.availableEditors ??
    NO_EDITORS;
  const { target, onNavigate } = props;
  const standaloneRef = scopeThreadRef(props.environmentId, STANDALONE_FILE_VIEWER_THREAD_ID);

  return (
    <Suspense fallback={<FileSurfaceLoading />}>
      <FilePreviewPanel
        key={`${props.environmentId}:${props.cwd}`}
        environmentId={props.environmentId}
        cwd={props.cwd}
        projectName={props.projectName}
        projectId={props.projectId}
        threadRef={standaloneRef}
        composerDraftTarget={standaloneRef}
        relativePath={target.path === "" ? null : target.path}
        keybindings={keybindings}
        availableEditors={availableEditors}
        openInShortcutEnabled={false}
        revealLine={target.line ?? null}
        revealRequestId={target.requestId}
        onOpenFile={(path) => onNavigate({ path })}
        onNavigateFolder={(path, folderTrail) =>
          onNavigate({ path, ...(folderTrail === path ? {} : { folderTrail }) })
        }
        folderTrail={target.folderTrail}
        onPendingChange={() => {}}
        selectedFilePending={false}
        workspaceMutationId={null}
      />
    </Suspense>
  );
}
