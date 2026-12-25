import { describe, expect, it } from "vite-plus/test";

import { EvieNotificationGate } from "./evieNotificationGate";

describe("EvieNotificationGate", () => {
  it("suppresses non-urgent notifications during 20s startup quiet window but lets urgent through", () => {
    const gate = new EvieNotificationGate(10_000);
    expect(gate.evaluate({ sourceKey: "t1", title: "Done", body: "Finished" }, 15_000)).toEqual({
      action: "suppress",
      reason: "startup_quiet",
    });

    expect(
      gate.evaluate({ sourceKey: "t1", title: "Approval", body: "Need ok", urgent: true }, 15_000),
    ).toEqual({ action: "emit", title: "Approval", body: "Need ok" });
  });

  it("enforces 60s per-source cooldown and coalesces rapid multi-source bursts", () => {
    const gate = new EvieNotificationGate(0);
    const t0 = 30_000;

    expect(gate.evaluate({ sourceKey: "s1", title: "A", body: "1" }, t0).action).toBe("emit");
    expect(gate.evaluate({ sourceKey: "s1", title: "A", body: "2" }, t0 + 10_000)).toEqual({
      action: "suppress",
      reason: "cooldown",
    });

    expect(gate.evaluate({ sourceKey: "s2", title: "B", body: "1" }, t0 + 1_000).action).toBe(
      "emit",
    );
    expect(gate.evaluate({ sourceKey: "s3", title: "C", body: "1" }, t0 + 2_000)).toMatchObject({
      action: "coalesce",
      count: 3,
    });

    // After 60s cooldown expires for s1, s1 emits again cleanly
    expect(gate.evaluate({ sourceKey: "s1", title: "A", body: "3" }, t0 + 65_000).action).toBe(
      "emit",
    );
  });
});
