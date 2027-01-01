/** Visible displacement of a row; plain scrolling without layout movement does not count. */
export function resolveVisibleRowShift(input: {
  readonly contentDeltaPx: number;
  readonly scrollDeltaPx: number;
  readonly contentShrank: boolean;
}): number {
  if (Math.abs(input.contentDeltaPx) < 0.5 && !input.contentShrank) return 0;
  return input.contentDeltaPx - input.scrollDeltaPx;
}

/**
 * Identifies newly appended live rows. History loads and thread switches yield no arrivals
 * except for a brand-new thread's first message just sent by the user.
 */
export function findLiveRowArrivals(
  knownIds: ReadonlySet<string>,
  nextIds: ReadonlyArray<string>,
  isFreshFirstSend: boolean,
): ReadonlyArray<string> {
  if (knownIds.size === 0) return isFreshFirstSend ? nextIds : [];
  const firstKnownIndex = nextIds.findIndex((id) => knownIds.has(id));
  if (firstKnownIndex === -1) return [];
  return nextIds.filter((id, index) => index > firstKnownIndex && !knownIds.has(id));
}
