import duckAfternoonFirstUrl from "./boot-ducks/duck-afternoon-first.webp";
import duckAfternoonLastUrl from "./boot-ducks/duck-afternoon-last.webp";
import duckAfternoonVideoUrl from "./boot-ducks/duck-afternoon.webm";
import duckLunchFirstUrl from "./boot-ducks/duck-lunch-first.webp";
import duckLunchLastUrl from "./boot-ducks/duck-lunch-last.webp";
import duckLunchVideoUrl from "./boot-ducks/duck-lunch.webm";
import duckMorningFirstUrl from "./boot-ducks/duck-morning-first.webp";
import duckMorningLastUrl from "./boot-ducks/duck-morning-last.webp";
import duckMorningVideoUrl from "./boot-ducks/duck-morning.webm";
import duckNightFirstUrl from "./boot-ducks/duck-night-first.webp";
import duckNightLastUrl from "./boot-ducks/duck-night-last.webp";
import duckNightVideoUrl from "./boot-ducks/duck-night.webm";
import duckSurpriseFirstUrl from "./boot-ducks/duck-surprise-first.webp";
import duckSurpriseLastUrl from "./boot-ducks/duck-surprise-last.webp";
import duckSurpriseVideoUrl from "./boot-ducks/duck-surprise.webm";
import duckWorkFirstUrl from "./boot-ducks/duck-work-first.webp";
import duckWorkLastUrl from "./boot-ducks/duck-work-last.webp";
import duckWorkVideoUrl from "./boot-ducks/duck-work.webm";

export type BootDuckSceneId = "morning" | "work" | "lunch" | "afternoon" | "night" | "surprise";

export interface BootDuckMediaSpec {
  readonly id: BootDuckSceneId;
  readonly videoUrl: string;
  readonly firstFrameUrl: string;
  readonly lastFrameUrl: string;
  readonly durationMs: number;
}

const WEEKDAY_SURPRISE_CHANCE = 0.12;
const WEEKEND_SURPRISE_CHANCE = 0.22;
const HANDOFF_FRESH_MS = 2500;

export const BOOT_DUCK_MEDIA: Readonly<Record<BootDuckSceneId, BootDuckMediaSpec>> = {
  morning: {
    id: "morning",
    videoUrl: duckMorningVideoUrl,
    firstFrameUrl: duckMorningFirstUrl,
    lastFrameUrl: duckMorningLastUrl,
    durationMs: 4032,
  },
  work: {
    id: "work",
    videoUrl: duckWorkVideoUrl,
    firstFrameUrl: duckWorkFirstUrl,
    lastFrameUrl: duckWorkLastUrl,
    durationMs: 4032,
  },
  lunch: {
    id: "lunch",
    videoUrl: duckLunchVideoUrl,
    firstFrameUrl: duckLunchFirstUrl,
    lastFrameUrl: duckLunchLastUrl,
    durationMs: 3833,
  },
  afternoon: {
    id: "afternoon",
    videoUrl: duckAfternoonVideoUrl,
    firstFrameUrl: duckAfternoonFirstUrl,
    lastFrameUrl: duckAfternoonLastUrl,
    durationMs: 4032,
  },
  night: {
    id: "night",
    videoUrl: duckNightVideoUrl,
    firstFrameUrl: duckNightFirstUrl,
    lastFrameUrl: duckNightLastUrl,
    durationMs: 4032,
  },
  surprise: {
    id: "surprise",
    videoUrl: duckSurpriseVideoUrl,
    firstFrameUrl: duckSurpriseFirstUrl,
    lastFrameUrl: duckSurpriseLastUrl,
    durationMs: 4032,
  },
};

export function isBootDuckSceneId(value: unknown): value is BootDuckSceneId {
  return typeof value === "string" && Object.hasOwn(BOOT_DUCK_MEDIA, value);
}

export function pickBootDuckScene(
  now: Date = new Date(),
  roll: number = Math.random(),
): BootDuckSceneId {
  const day = now.getDay();
  const isWeekend = day === 0 || day === 6;
  const surpriseThreshold = isWeekend ? WEEKEND_SURPRISE_CHANCE : WEEKDAY_SURPRISE_CHANCE;
  if (roll >= 0 && roll < surpriseThreshold) return "surprise";

  const hour = now.getHours();
  if (hour >= 5 && hour < 10) return "morning";
  if (hour >= 10 && hour < 12) return "work";
  if (hour >= 12 && hour < 14) return "lunch";
  if (hour >= 14 && hour < 19) return "afternoon";
  return "night";
}

interface BootHandoffState {
  readonly sceneId: BootDuckSceneId;
  settledAt: number | null;
  consumedByEmpty: boolean;
}

let bootHandoff: BootHandoffState | null = null;

/** Record the scene selected for the active launch overlay. */
export function recordActiveBootScene(sceneId: BootDuckSceneId): void {
  bootHandoff = { sceneId, settledAt: null, consumedByEmpty: false };
}

/** Mark the launch overlay finished so an immediate blank-chat landing stays settled at rest. */
export function markBootSceneSettled(sceneId: BootDuckSceneId, now = Date.now()): void {
  if (bootHandoff === null || bootHandoff.sceneId !== sceneId) {
    bootHandoff = { sceneId, settledAt: now, consumedByEmpty: false };
  } else {
    bootHandoff.settledAt = now;
  }
}

/**
 * Decide which duck scene an empty chat greeting shows and whether it should play once on mount.
 * - If the user just landed from the launch screen that already played its motion, keep the same
 *   duck settled still on its final frame instead of replaying immediately.
 * - Otherwise (e.g. creating a new blank thread later), play once and freeze on the final frame.
 */
export function resolveEmptyGreetingDuck(now: Date = new Date()): {
  readonly scene: BootDuckMediaSpec;
  readonly playOnMount: boolean;
} {
  if (bootHandoff !== null && !bootHandoff.consumedByEmpty) {
    const activeBootStillRunning = bootHandoff.settledAt === null;
    const justFinishedBoot =
      bootHandoff.settledAt !== null && now.getTime() - bootHandoff.settledAt <= HANDOFF_FRESH_MS;
    if (activeBootStillRunning || justFinishedBoot) {
      bootHandoff.consumedByEmpty = true;
      return {
        scene: BOOT_DUCK_MEDIA[bootHandoff.sceneId],
        playOnMount: false,
      };
    }
  }
  return {
    scene: BOOT_DUCK_MEDIA[pickBootDuckScene(now)],
    playOnMount: true,
  };
}

export function __resetBootDuckHandoffForTests(): void {
  bootHandoff = null;
}
