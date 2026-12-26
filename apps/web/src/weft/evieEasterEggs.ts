import { useEffect, useState } from "react";

/** Evie robot visor accents: cozy night mode late at night, golden visor tint on Friday. */
export type EvieDress = "night" | "friday" | null;

export function evieDressAt(now: Date): EvieDress {
  const hour = now.getHours();
  if (hour >= 23 || hour < 5) return "night";
  return now.getDay() === 5 ? "friday" : null;
}

export function useEvieDress(): EvieDress {
  const [dress, setDress] = useState(() => evieDressAt(new Date()));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the wall clock is external; re-read it when the window comes back and once a minute
  useEffect(() => {
    const update = () => setDress(evieDressAt(new Date()));
    const timer = window.setInterval(update, 60_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return dress;
}

const THANKS = /谢谢|多谢|感谢|谢啦|thx|thanks|thank you|ty\b/i;

export function isThanks(text: string): boolean {
  return THANKS.test(text);
}

const MILESTONES = new Set([100, 500, 1000, 2000, 5000, 10000]);

export function isMilestone(count: number): boolean {
  return MILESTONES.has(count);
}

/** A message counts once, and only while it is new: history loading back in never celebrates. */
const FRESH_MS = 15_000;
const COUNT_KEY = "evie.eggs.sent";
const counted = new Set<string>();

type CountStore = Pick<Storage, "getItem" | "setItem">;

function browserStore(): CountStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function countFreshMessage(
  id: string,
  createdAt: string,
  now = Date.now(),
  store: CountStore | null = browserStore(),
): number | null {
  if (store === null || counted.has(id) || now - Date.parse(createdAt) > FRESH_MS) return null;
  counted.add(id);
  try {
    const count = (Number(store.getItem(COUNT_KEY) ?? "0") || 0) + 1;
    store.setItem(COUNT_KEY, String(count));
    return count;
  } catch {
    return null;
  }
}
