import { describe, expect, it } from "vite-plus/test";

import { countFreshMessage, evieDressAt, isMilestone, isThanks } from "./evieEasterEggs";

describe("Evie easter eggs", () => {
  it("dresses the duck for late night and Friday", () => {
    expect(evieDressAt(new Date(2026, 10, 30, 23, 30))).toBe("night");
    expect(evieDressAt(new Date(2026, 10, 30, 3, 0))).toBe("night");
    expect(evieDressAt(new Date(2026, 11, 4, 14, 0))).toBe("friday");
    expect(evieDressAt(new Date(2026, 11, 4, 23, 30))).toBe("night");
    expect(evieDressAt(new Date(2026, 10, 30, 14, 0))).toBeNull();
  });

  it("hears thanks in Chinese and English", () => {
    for (const text of ["谢谢", "太好了，多谢！", "thanks a lot", "Thank you", "感谢"]) {
      expect(isThanks(text)).toBe(true);
    }
    expect(isThanks("帮我看看这个 bug")).toBe(false);
  });

  it("celebrates round counts only", () => {
    expect(isMilestone(100)).toBe(true);
    expect(isMilestone(1000)).toBe(true);
    expect(isMilestone(101)).toBe(false);
  });

  it("counts a message once and only while it is new", () => {
    const now = Date.parse("2026-11-30T12:00:00Z");
    const saved = new Map<string, string>();
    const store = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    };
    expect(countFreshMessage("m-old", "2026-11-30T11:00:00Z", now, store)).toBeNull();
    expect(countFreshMessage("m-new", "2026-11-30T11:59:58Z", now, store)).toBe(1);
    expect(countFreshMessage("m-new", "2026-11-30T11:59:58Z", now, store)).toBeNull();
    expect(countFreshMessage("m-next", "2026-11-30T11:59:59Z", now, store)).toBe(2);
  });
});
