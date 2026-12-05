import { useEffect, useMemo, type ReactNode } from "react";
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import { Spinner } from "../../../../apps/web/src/components/ui/spinner.tsx";
import { ReadOnlyThreadTimeline } from "../../../../apps/web/src/components/chat/ReadOnlyThreadTimeline.tsx";
import type { TurnItemSource } from "../../../../apps/web/src/components/chat/timelineRowContext.ts";
import { orchestrationEnvironment } from "../../../../apps/web/src/state/orchestration.ts";
import { useEnvironmentThread } from "../../../../apps/web/src/state/threads.ts";
import type { ActiveBotConversation } from "./botConversationStore.ts";

const NO_ATTACHMENT_URLS: ReadonlyMap<string, string> = new Map();
const noAttachmentUrls = () => NO_ATTACHMENT_URLS;
const ignore = () => {};
const renderNoHtml = () => null;

/**
 * Presentational shell for the GrokBot-style in-place Bot-to-Bot conversation view:
 * clean scrollable dialogue body + ONE centered "关闭聊天" pill at the bottom.
 */
export function BotConversationOverlayView({
  onClose,
  children,
}: {
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Escape closes the in-place Bot-to-Bot overlay
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      data-bot-conversation-overlay="true"
      data-testid="bot-conversation-overlay"
      className="absolute inset-0 z-30 flex min-h-0 flex-col bg-background"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
      <div className="flex shrink-0 items-center justify-center border-t border-border/40 bg-background/95 px-4 py-3 backdrop-blur-sm">
        <button
          type="button"
          data-testid="bot-conversation-close"
          onClick={onClose}
          className="inline-flex h-8 cursor-pointer items-center justify-center rounded-full border border-border/75 bg-card/85 px-5 text-xs font-medium text-foreground shadow-2xs outline-none transition-colors hover:border-border hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          {gt`Close chat`}
        </button>
      </div>
    </div>
  );
}

/**
 * Live-connected Bot-to-Bot conversation overlay rendering the target thread's real messages
 * read-only in place over the host Bot's chat canvas.
 */
export function BotConversationOverlay({
  conversation,
  onClose,
}: {
  readonly conversation: ActiveBotConversation;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { environmentId, targetThreadId } = conversation;
  const threadState = useEnvironmentThread(environmentId, targetThreadId);
  const projection = Option.getOrNull(threadState.data);

  const turnItemSource = useMemo<TurnItemSource>(
    () => ({
      detail: (input) => orchestrationEnvironment.turnItem({ environmentId, input }),
    }),
    [environmentId],
  );

  return (
    <BotConversationOverlayView onClose={onClose}>
      {projection === null ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
          <Spinner size="sm" />
          <span>{gt`Loading conversation…`}</span>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <ReadOnlyThreadTimeline
            threadKey={`bot-conv-${encodeURIComponent(targetThreadId)}`}
            projection={projection}
            historyControls={undefined}
            turnItemSource={turnItemSource}
            attachmentUrls={noAttachmentUrls}
            onImageExpand={ignore}
            onFileOpen={ignore}
            renderHtmlRender={renderNoHtml}
          >
            {() => null}
          </ReadOnlyThreadTimeline>
        </div>
      )}
    </BotConversationOverlayView>
  );
}
