import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { createContext } from "react";

import { useRightPanelStore } from "../../rightPanelStore";

type FileLinkOpener = (
  threadRef: ScopedThreadRef,
  relativePath: string,
  line: number | undefined,
) => void;

/** The side panel, unless the surface hosts the file dialog: a link elsewhere would open nothing. */
export const FileLinkOpenerContext = createContext<FileLinkOpener>(
  (threadRef, relativePath, line) =>
    useRightPanelStore.getState().openFile(threadRef, relativePath, line),
);

export type BrowserPreviewOpener = (input: {
  readonly threadRef: ScopedThreadRef;
  readonly url: string;
  readonly filePath: string;
}) => void;

/**
 * Optional override for HTML/browser previews on surfaces that do not host a thread right panel
 * (such as Bot Rooms), preventing clicks from opening a browser tab in another thread's panel.
 */
export const BrowserPreviewOpenerContext = createContext<BrowserPreviewOpener | null>(null);
