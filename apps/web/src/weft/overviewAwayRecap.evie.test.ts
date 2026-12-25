import { describe, expect, it } from "vite-plus/test";

import { AWAY_RECAP_THRESHOLD_MS, computeAwayRecap } from "./overviewAwayRecap.logic";

describe("computeAwayRecap", () => {
  it("returns null when away duration is below 5 minutes", () => {
    expect(
      computeAwayRecap({
        lastActiveAtMs: 1_000,
        returnedAtMs: 1_000 + AWAY_RECAP_THRESHOLD_MS - 1_000,
        attentionCount: 2,
        doneCount: 1,
        workingCount: 1,
      }),
    ).toBeNull();
  });

  it("returns null when nothing is waiting, done, or working", () => {
    expect(
      computeAwayRecap({
        lastActiveAtMs: 0,
        returnedAtMs: 15 * 60_000,
        attentionCount: 0,
        doneCount: 0,
        workingCount: 0,
      }),
    ).toBeNull();
  });

  it("computes rounded away minutes and counts when returning after >= 5 minutes", () => {
    expect(
      computeAwayRecap({
        lastActiveAtMs: 0,
        returnedAtMs: 12 * 60_000,
        attentionCount: 3,
        doneCount: 2,
        workingCount: 1,
      }),
    ).toEqual({
      awayMinutes: 12,
      attentionCount: 3,
      doneCount: 2,
      workingCount: 1,
    });
  });
});
