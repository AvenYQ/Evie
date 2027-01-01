/** Minimum dwell time for each live tool/activity label so rapid calls remain readable. */
export const MIN_ACTIVITY_HOLD_MS = 1_000;
/** Delay before showing an inter-tool "Thinking" label so sub-second gaps never flicker. */
export const THINKING_DEBOUNCE_MS = 1_000;

const EMPTY_KEY = "__evie_activity_empty__";

interface ActivityEntry<A> {
  readonly key: string;
  readonly content: A | null;
}

export interface DisplayedActivity<A> extends ActivityEntry<A> {
  readonly threadKey: string;
  /** Group scope; when it changes, the previous tool moved into settled history above. */
  readonly scope: string;
  readonly isThinking: boolean;
  readonly since: number;
  readonly holdUntil: number;
  readonly previous: ActivityEntry<A> | null;
}

export interface IncomingActivity<A> extends ActivityEntry<A> {
  readonly threadKey: string;
  readonly scope: string;
  readonly isThinking: boolean;
  readonly isTurnStart: boolean;
  readonly holdExpired: boolean;
}

/**
 * Keeps each live activity label visible for at least 1 second and suppresses brief (< 1s)
 * "Thinking" flashes between consecutive tool calls.
 */
export function transitionStableActivity<A>(
  current: DisplayedActivity<A> | null,
  incoming: IncomingActivity<A>,
  now: () => number,
): DisplayedActivity<A> {
  const { threadKey, scope, key, content, isThinking, isTurnStart, holdExpired } = incoming;

  const show = (previous: ActivityEntry<A> | null): DisplayedActivity<A> => {
    const t = now();
    return {
      threadKey,
      scope,
      key,
      content,
      isThinking,
      since: t,
      holdUntil: t + MIN_ACTIVITY_HOLD_MS,
      previous,
    };
  };

  const deferThinking = (previous: ActivityEntry<A> | null): DisplayedActivity<A> => {
    const t = now();
    return {
      threadKey,
      scope,
      key: EMPTY_KEY,
      content: null,
      isThinking: true,
      since: t,
      holdUntil: t + THINKING_DEBOUNCE_MS,
      previous,
    };
  };

  if (current === null || current.threadKey !== threadKey) {
    return isThinking && !isTurnStart ? deferThinking(null) : show(null);
  }

  const outgoing: ActivityEntry<A> = { key: current.key, content: current.content };

  if (current.key === key && (isThinking || current.scope === scope)) {
    const previous = holdExpired ? null : current.previous;
    return current.content === content && current.previous === previous && current.scope === scope
      ? current
      : { ...current, scope, content, previous };
  }

  if (current.key === EMPTY_KEY) {
    return isThinking && !holdExpired ? current : show(outgoing);
  }

  if (!current.isThinking && current.scope !== scope) {
    return isThinking ? deferThinking(outgoing) : show(outgoing);
  }

  const baseHoldEnd = current.since + MIN_ACTIVITY_HOLD_MS;
  const extendedForThinking = current.holdUntil > baseHoldEnd;
  if (isThinking && !current.isThinking && !extendedForThinking) {
    return {
      ...current,
      holdUntil: Math.max(baseHoldEnd, now()) + THINKING_DEBOUNCE_MS,
    };
  }
  if (!isThinking && extendedForThinking) {
    return { ...current, holdUntil: baseHoldEnd };
  }
  return holdExpired ? show(outgoing) : current;
}
