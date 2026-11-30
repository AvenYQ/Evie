import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { lastGreetingKey, pickEvieGreeting } from "./evieGreeting";

const at = (iso: string) => new Date(iso);
const stored = new Map<string, string>();

beforeEach(() => {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  stored.clear();
});

it("picks a line that fits the local time of day", () => {
  vi.spyOn(Math, "random").mockReturnValue(0);
  // Wednesday, so no weekday extras; random 0 takes the time-of-day pool and its first line.
  expect(pickEvieGreeting(at("2026-12-02T08:00:00")).line).toContain("Morning");
  expect(pickEvieGreeting(at("2026-12-02T12:30:00")).line).toContain("Lunch");
  expect(pickEvieGreeting(at("2026-12-02T15:00:00")).line).toContain("Afternoon");
  expect(pickEvieGreeting(at("2026-12-02T20:00:00")).line).toContain("Evening");
  expect(pickEvieGreeting(at("2026-12-02T02:00:00")).line).toContain("still up");
});

it("never repeats the line shown last time", () => {
  vi.spyOn(Math, "random").mockReturnValue(0);
  const first = pickEvieGreeting(at("2026-12-02T08:00:00")).line;
  localStorage.setItem(lastGreetingKey, first);
  expect(pickEvieGreeting(at("2026-12-02T08:00:00")).line).not.toBe(first);
});

it("adds weekend lines on Saturdays", () => {
  const seen = new Set<string>();
  const random = vi.spyOn(Math, "random");
  for (let i = 0; i < 40; i++) {
    // First draw keeps the contextual pool; second walks every slot of it.
    random.mockReturnValueOnce(0).mockReturnValueOnce(i / 40);
    seen.add(pickEvieGreeting(at("2026-12-05T10:00:00")).line);
  }
  expect([...seen].some((line) => line.includes("Weekend"))).toBe(true);
});
