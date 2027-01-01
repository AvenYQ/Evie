import { useLayoutEffect, useState, type ReactNode } from "react";

import { useDeadlinePassed } from "../hooks/useDeadline";
import { transitionStableActivity, type DisplayedActivity } from "./stableActivity.logic";
import { isWeftMotionSurfaceActive } from "./useEvieTimelineMotion";

/** Window to hand off the displayed label when ThinkingRow swaps with LiveWorkEntryRow. */
const HANDOFF_WINDOW_MS = 100;
const TURN_START_WINDOW_MS = 1_500;

let lastHandedOff: { readonly state: DisplayedActivity<ReactNode>; readonly at: number } | null =
  null;

function resumeHandedOff(): DisplayedActivity<ReactNode> | null {
  return lastHandedOff && Date.now() - lastHandedOff.at < HANDOFF_WINDOW_MS
    ? lastHandedOff.state
    : null;
}

export function resetEvieStableActivityCache(): void {
  lastHandedOff = null;
}

/**
 * Holds each live tool/thinking label readable for at least 1s, suppresses sub-second Thinking
 * flashes between consecutive tool calls, and cross-slides outgoing/incoming labels cleanly.
 */
export function EvieStableActivity({
  threadKey,
  scope,
  activityKey,
  isThinking = false,
  turnStartedAt = null,
  children,
}: {
  readonly threadKey: string;
  readonly scope: string;
  readonly activityKey: string;
  readonly isThinking?: boolean;
  readonly turnStartedAt?: string | null;
  readonly children: ReactNode;
}) {
  if (!isWeftMotionSurfaceActive()) {
    return <>{children}</>;
  }
  return (
    <EvieStableActivityInner
      threadKey={threadKey}
      scope={scope}
      activityKey={activityKey}
      isThinking={isThinking}
      turnStartedAt={turnStartedAt}
    >
      {children}
    </EvieStableActivityInner>
  );
}

function EvieStableActivityInner({
  threadKey,
  scope,
  activityKey,
  isThinking,
  turnStartedAt,
  children,
}: {
  readonly threadKey: string;
  readonly scope: string;
  readonly activityKey: string;
  readonly isThinking: boolean;
  readonly turnStartedAt: string | null;
  readonly children: ReactNode;
}) {
  const incoming = {
    threadKey,
    scope,
    key: activityKey,
    content: children,
    isThinking,
  };

  const [state, setState] = useState<DisplayedActivity<ReactNode>>(() => {
    const isTurnStart =
      turnStartedAt !== null && Date.now() - Date.parse(turnStartedAt) < TURN_START_WINDOW_MS;
    const prior = resumeHandedOff();
    const holdExpired = prior !== null && Date.now() >= prior.holdUntil;
    const next = transitionStableActivity(
      prior,
      { ...incoming, isTurnStart, holdExpired },
      Date.now,
    );
    return { ...next, previous: null };
  });

  const holdExpired = useDeadlinePassed(state.holdUntil);
  const displayed = transitionStableActivity(
    state,
    { ...incoming, isTurnStart: false, holdExpired },
    Date.now,
  );
  if (displayed !== state) setState(displayed);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands off the visible label across row-kind swaps (Thinking <-> LiveWorkEntry)
  useLayoutEffect(() => {
    lastHandedOff = { state: displayed, at: Date.now() };
    return () => {
      lastHandedOff = { state: displayed, at: Date.now() };
    };
  }, [displayed]);

  const { previous } = displayed;
  return (
    <div
      data-evie-motion="activity"
      data-evie-motion-key={displayed.key}
      className="relative min-h-6 w-full min-w-0 overflow-clip"
    >
      {previous ? (
        <div
          key={`out:${previous.key}`}
          aria-hidden="true"
          data-evie-activity-phase="out"
          className="absolute inset-x-0 top-0 motion-reduce:hidden"
        >
          {previous.content}
        </div>
      ) : null}
      <div key={displayed.key} data-evie-activity-phase={previous ? "in" : undefined}>
        {displayed.content}
      </div>
    </div>
  );
}
