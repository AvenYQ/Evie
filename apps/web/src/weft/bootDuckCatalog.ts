export type BootDuckSceneId = "morning" | "work" | "lunch" | "afternoon" | "night" | "surprise";

export interface BootDuckMediaSpec {
  readonly id: BootDuckSceneId;
  readonly expression: "happy" | "calm" | "wink" | "curious" | "sleepy" | "love";
  readonly durationMs: number;
}

const WEEKDAY_SURPRISE_CHANCE = 0.12;
const WEEKEND_SURPRISE_CHANCE = 0.22;
const HANDOFF_FRESH_MS = 2500;

export const BOOT_DUCK_MEDIA: Readonly<Record<BootDuckSceneId, BootDuckMediaSpec>> = {
  morning: {
    id: "morning",
    expression: "happy",
    durationMs: 920,
  },
  work: {
    id: "work",
    expression: "calm",
    durationMs: 880,
  },
  lunch: {
    id: "lunch",
    expression: "wink",
    durationMs: 900,
  },
  afternoon: {
    id: "afternoon",
    expression: "curious",
    durationMs: 900,
  },
  night: {
    id: "night",
    expression: "sleepy",
    durationMs: 940,
  },
  surprise: {
    id: "surprise",
    expression: "love",
    durationMs: 960,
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
 * Decide which boot scene an empty chat greeting adopts and whether it plays its 1-pass wake
 * sequence on mount:
 * - Landing immediately from the launch screen keeps the robot settled calm at rest.
 * - Opening a new blank thread plays one crisp wake-up greeting and rests still.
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
