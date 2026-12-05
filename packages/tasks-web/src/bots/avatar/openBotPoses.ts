import type {
  OpenBotCustomState,
  OpenBotPoseContext,
  OpenBotPoseResult,
} from "../../../vendor/avatarEngines.mjs";
import type { BotAvatarState } from "./avatarCatalog.ts";

const TAU = Math.PI * 2;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function hashSeed(seed: number, salt: number): number {
  const raw = Math.sin(seed * 12.9898 + salt * 78.233) * 43758.5453;
  return raw - Math.floor(raw);
}

function naturalBlink(seed: number, elapsed: number): number {
  const period = 3.8 + hashSeed(seed, 17) * 2.2;
  const phase = (((elapsed + hashSeed(seed, 29) * period) % period) + period) % period;
  const duration = 0.16;
  if (phase > duration) return 0;
  return Math.sin((Math.PI * phase) / duration);
}

/**
 * Pure character-driven OpenBot poses with zero ribbons, cages, or floating billboards.
 * Each state communicates real task status strictly through posture, rhythm, and eyes.
 */
export const EVIE_OPENBOT_POSES: Readonly<
  Record<Exclude<BotAvatarState, "idle">, OpenBotCustomState>
> = {
  thinking: {
    id: "evie-thinking",
    pose(ctx: OpenBotPoseContext): OpenBotPoseResult {
      const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
      return {
        ...base,
        yaw: base.yaw + 0.14 + 0.05 * sway * wave(6.8),
        pitch: base.pitch + 0.09 + 0.02 * wave(5.4),
        roll: -6 + 1.6 * wave(4.2),
        lift: -0.55 * (1 - Math.cos((TAU * t) / 5.0)) * live,
        gazeX: 0.55 + 0.25 * wave(5.2),
        gazeY: -0.78,
        squintL: 0.18,
        squintR: 0.36 + 0.08 * wave(3.3),
        blink: reducedMotion ? 0 : naturalBlink(seed, t * 0.65),
        eyes: { arc: 0, slit: 0 },
        ribbons: 0,
        cage: 0,
        sweep: 0,
        marks: [],
      };
    },
  },
  working: {
    id: "evie-working",
    pose(ctx: OpenBotPoseContext): OpenBotPoseResult {
      const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
      const pulse = wave(0.68);
      const scan = wave(2.2, 0.4);
      return {
        ...base,
        yaw: base.yaw + 0.09 * sway * wave(2.4, 0.3),
        pitch: base.pitch - 0.06,
        roll: 3.2 + 0.9 * pulse,
        lift: -0.45 * (0.5 + 0.5 * pulse) * live,
        sy: 0.985 - 0.012 * pulse,
        sx: 1.008 + 0.008 * pulse,
        squintL: 0.22,
        squintR: 0.22,
        gazeX: reducedMotion ? 0.18 : 0.62 * scan,
        gazeY: reducedMotion ? 0.25 : 0.24 + 0.14 * wave(3.6, 1.1),
        blink: reducedMotion ? 0 : naturalBlink(seed, t * 1.15),
        eyes: { arc: 0, slit: 0 },
        ribbons: 0,
        cage: 0,
        sweep: 0,
        marks: [],
      };
    },
  },
  waiting: {
    id: "evie-waiting",
    pose(ctx: OpenBotPoseContext): OpenBotPoseResult {
      const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
      const breath = 0.5 * (1 - Math.cos((TAU * t) / 4.4));
      return {
        ...base,
        yaw: base.yaw + 0.06 * sway * wave(6.2),
        pitch: base.pitch + 0.04 + 0.025 * breath * live,
        roll: 7.5 + 1.4 * wave(5.4, 1.2),
        lift: -0.5 * breath * live,
        sy: 1 + 0.022 * breath * live,
        sx: 1 - 0.011 * breath * live,
        gazeX: reducedMotion ? 0 : 0.18 * wave(6.8),
        gazeY: -0.12,
        squintL: 0,
        squintR: 0,
        blink: reducedMotion ? 0 : naturalBlink(seed, t * 0.7),
        eyes: { arc: 0, slit: 0 },
        ribbons: 0,
        cage: 0,
        sweep: 0,
        marks: [],
      };
    },
  },
  done: {
    id: "evie-done",
    pose(ctx: OpenBotPoseContext): OpenBotPoseResult {
      const { t, reducedMotion, live, sway, wave, base } = ctx;
      const cycle = 1.15;
      const phase = reducedMotion ? 0.5 : (((t % cycle) + cycle) % cycle) / cycle;
      const hop = 4 * phase * (1 - phase);
      const squash = reducedMotion ? 0 : clamp(1 - Math.min(phase, 1 - phase) / 0.14, 0, 1);
      return {
        ...base,
        yaw: base.yaw + 0.09 * sway * wave(cycle * 2, 0.5),
        pitch: base.pitch + 0.05,
        roll: 4.2 * wave(cycle * 2),
        lift: reducedMotion ? 0 : -2.6 * hop * live,
        sy: 1 - 0.07 * squash * live + 0.03 * hop * live,
        sx: 1 + 0.055 * squash * live - 0.015 * hop * live,
        gazeX: 0,
        gazeY: -0.1,
        squintL: 0,
        squintR: 0,
        blink: 0,
        eyes: { arc: 1, slit: 0 },
        ribbons: 0,
        cage: 0,
        sweep: 0,
        marks: [],
      };
    },
  },
  blocked: {
    id: "evie-blocked",
    pose(ctx: OpenBotPoseContext): OpenBotPoseResult {
      const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
      return {
        ...base,
        yaw: base.yaw + 0.13 * sway * wave(2.2),
        pitch: base.pitch - 0.08,
        roll: -5.5 + 2.0 * wave(2.6, 0.7),
        lift: 0.55 * live,
        sy: 0.975,
        sx: 1.018,
        gazeX: reducedMotion ? -0.25 : -0.38 * wave(3.1),
        gazeY: 0.42,
        squintL: 0.14,
        squintR: 0.42,
        blink: reducedMotion ? 0 : naturalBlink(seed, t * 0.8),
        eyes: { arc: 0, slit: 0 },
        ribbons: 0,
        cage: 0,
        sweep: 0,
        marks: [],
      };
    },
  },
};
