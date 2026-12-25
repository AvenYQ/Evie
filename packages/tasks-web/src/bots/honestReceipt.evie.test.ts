import { describe, expect, it } from "vite-plus/test";

import { computeHonestReceipt } from "./honestReceipt.ts";

describe("computeHonestReceipt", () => {
  it("returns ? when no verification events exist", () => {
    const res = computeHonestReceipt([]);
    expect(res.glyph).toBe("?");
    expect(res.recoveredAfterFailure).toBe(false);
  });

  it("returns ✓ when all checks pass cleanly", () => {
    const res = computeHonestReceipt([{ kind: "check_passed" }, { kind: "run_completed" }]);
    expect(res.glyph).toBe("✓");
    expect(res.passedCount).toBe(2);
    expect(res.failedCount).toBe(0);
  });

  it("enforces monotonic downgrade: keeps ! even after retry passes", () => {
    const res = computeHonestReceipt([
      { kind: "tool_failed", detail: "lint failed" },
      { kind: "check_passed", detail: "retry passed" },
      { kind: "run_completed" },
    ]);
    expect(res.glyph).toBe("!");
    expect(res.failedCount).toBe(1);
    expect(res.recoveredAfterFailure).toBe(true);
    expect(res.labelEn).toContain("Passed after retry");
  });
});
