export type HonestReceiptGlyph = "?" | "✓" | "!";

export interface HonestReceiptEvent {
  readonly kind: "check_passed" | "check_failed" | "tool_failed" | "run_failed" | "run_completed";
  readonly detail?: string | undefined;
}

export interface HonestReceiptSummary {
  readonly glyph: HonestReceiptGlyph;
  readonly passedCount: number;
  readonly failedCount: number;
  readonly recoveredAfterFailure: boolean;
  readonly labelZh: string;
  readonly labelEn: string;
}

/**
 * Monotonic honest-receipt calculator (`?` unverified, `✓` clean pass, `!` any failure).
 * Prior failures are never erased on retry so humans always see degraded runs.
 */
export function computeHonestReceipt(
  events: ReadonlyArray<HonestReceiptEvent>,
): HonestReceiptSummary {
  let passedCount = 0;
  let failedCount = 0;
  let sawFailureBeforePass = false;

  for (const event of events) {
    if (
      event.kind === "check_failed" ||
      event.kind === "tool_failed" ||
      event.kind === "run_failed"
    ) {
      failedCount += 1;
    } else if (event.kind === "check_passed" || event.kind === "run_completed") {
      passedCount += 1;
      if (failedCount > 0) {
        sawFailureBeforePass = true;
      }
    }
  }

  if (failedCount > 0) {
    return {
      glyph: "!",
      passedCount,
      failedCount,
      recoveredAfterFailure: sawFailureBeforePass,
      labelZh: sawFailureBeforePass
        ? `重试后通过（曾失败 ${failedCount} 次）`
        : `执行含 ${failedCount} 次失败`,
      labelEn: sawFailureBeforePass
        ? `Passed after retry (${failedCount} prior failure${failedCount === 1 ? "" : "s"})`
        : `${failedCount} failure${failedCount === 1 ? "" : "s"} recorded`,
    };
  }

  if (passedCount > 0) {
    return {
      glyph: "✓",
      passedCount,
      failedCount: 0,
      recoveredAfterFailure: false,
      labelZh: `已验证通过 (${passedCount})`,
      labelEn: `Verified clean (${passedCount})`,
    };
  }

  return {
    glyph: "?",
    passedCount: 0,
    failedCount: 0,
    recoveredAfterFailure: false,
    labelZh: "待验证",
    labelEn: "Unverified",
  };
}
