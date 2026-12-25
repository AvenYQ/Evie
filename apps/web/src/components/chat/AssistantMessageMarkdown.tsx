import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ComponentProps } from "react";

import ChatMarkdown from "../ChatMarkdown";
import { MESSAGE_HEADING_LEVEL } from "./TimelineRowParts";

/**
 * An agent's reply. A chat message and a task's output both render through here, so whatever a
 * reply can show in chat, an output shows too.
 */
export function AssistantMessageMarkdown({
  filePanelRef,
  onOpenFile: _onOpenFile,
  threadRef,
  ...props
}: Omit<ComponentProps<typeof ChatMarkdown>, "lineBreaks" | "headingLevelOffset"> & {
  readonly filePanelRef?: ScopedThreadRef | undefined;
  readonly onOpenFile?: ((path: string, line?: number) => void) | undefined;
}) {
  // A chat reply's single line breaks are lines (poems, addresses, label above a path).
  return (
    <ChatMarkdown
      {...props}
      threadRef={threadRef ?? filePanelRef}
      lineBreaks
      headingLevelOffset={MESSAGE_HEADING_LEVEL}
    />
  );
}
