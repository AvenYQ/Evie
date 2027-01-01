import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import { useState } from "react";
import { ComposerChildApprovalCard } from "~/weft/ComposerChildApprovalCard";
import { useEnvironmentScope } from "../../state/session";
import { childThreadApprovalsAtom, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

function ChildApproval({
  entry,
  entries,
  activeIndex,
  onSelectIndex,
  onOpenThread,
  suppressShortcuts,
  embeddedInDock = false,
}: {
  entry: ChildThreadApproval;
  entries: ReadonlyArray<ChildThreadApproval>;
  activeIndex: number;
  onSelectIndex: (index: number) => void;
  onOpenThread?: (threadId: ThreadId, environmentId: EnvironmentId) => void;
  suppressShortcuts?: boolean;
  embeddedInDock?: boolean;
}) {
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  return (
    <ComposerChildApprovalCard
      key={`${entry.thread.environmentId}:${entry.thread.threadId}:${entry.approval.requestId}`}
      entry={entry}
      remainingCount={Math.max(0, entries.length - 1)}
      disabled={!canRespond}
      suppressShortcuts={suppressShortcuts ?? false}
      embeddedInDock={embeddedInDock}
      {...(onOpenThread ? { onOpenThread } : {})}
      {...(entries.length > 1
        ? {
            switcher: {
              entries,
              activeIndex,
              onSelect: onSelectIndex,
            },
          }
        : {})}
      onRespondToApproval={async (requestId, decision) => {
        if (!canRespond) return;
        return respond({
          environmentId: entry.thread.environmentId,
          input: { threadId: entry.thread.threadId, requestId, decision },
        });
      }}
    />
  );
}

export function ChildThreadApprovals({
  threadRef,
  onOpenThread,
  suppressShortcuts,
  embeddedInDock = false,
}: {
  threadRef: ScopedThreadRef | null;
  onOpenThread?: (threadId: ThreadId, environmentId: EnvironmentId) => void;
  suppressShortcuts?: boolean;
  embeddedInDock?: boolean;
}) {
  const approvals = useAtomValue(childThreadApprovalsAtom(threadRef));
  const [selectedIndex, setSelectedIndex] = useState(0);
  if (approvals.length === 0) return null;
  const activeIndex = Math.min(selectedIndex, approvals.length - 1);
  const activeEntry = approvals[activeIndex]!;
  const content = (
    <ChildApproval
      entry={activeEntry}
      entries={approvals}
      activeIndex={activeIndex}
      onSelectIndex={setSelectedIndex}
      embeddedInDock={embeddedInDock}
      {...(onOpenThread ? { onOpenThread } : {})}
      {...(suppressShortcuts !== undefined ? { suppressShortcuts } : {})}
    />
  );
  return embeddedInDock ? content : <div className="mb-2">{content}</div>;
}
