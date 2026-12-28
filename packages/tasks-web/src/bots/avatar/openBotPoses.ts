import type { BotAvatarExpressionId } from "@t3tools/tasks-contracts/v1";
import type {
  OpenBotCustomState,
  OpenBotPoseContext,
  OpenBotPoseResult,
  OpenBotStateInput,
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
 * Computes a compact-size amplification factor (0 for large >=44px avatars, up to 1 for <=24px rows)
 * so 26px sidebar avatars communicate every state clearly without over-animating large hero stages.
 */
function compactScaleForSize(size: number | undefined): number {
  if (size === undefined || !Number.isFinite(size)) return 0;
  return clamp((44 - size) / 20, 0, 1);
}

function buildOpenBotPoses(
  compactScale: number,
  suffix: string,
): Readonly<Record<Exclude<BotAvatarState, "idle">, OpenBotCustomState>> {
  const c = compactScale;
  return {
    thinking: {
      id: `evie-thinking${suffix}`,
      pose(ctx: OpenBotPoseContext): OpenBotPoseResult {
        const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
        const floatWave = 0.5 * (1 - Math.cos((TAU * t) / 3.8));
        return {
          ...base,
          yaw: base.yaw + 0.16 + (0.07 + 0.05 * c) * sway * wave(5.4),
          pitch: base.pitch + 0.11 + 0.03 * wave(4.2),
          roll: -(8 + 5.5 * c) + (2.0 + 1.4 * c) * wave(3.4),
          lift: -(1.4 + 3.6 * c) * floatWave * live,
          sy: 1 + (0.018 + 0.025 * c) * floatWave * live,
          sx: 1 - (0.012 + 0.018 * c) * floatWave * live,
          gazeX: 0.58 + 0.28 * wave(4.4),
          gazeY: -0.82,
          squintL: 0.16,
          squintR: 0.4 + 0.08 * wave(3.0),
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
      id: `evie-working${suffix}`,
      pose(ctx: OpenBotPoseContext): OpenBotPoseResult {
        const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
        const pulse = wave(0.58);
        const cadence = 0.5 + 0.5 * pulse;
        const rock = wave(1.16, 0.35);
        const scan = wave(1.8, 0.4);
        return {
          ...base,
          yaw: base.yaw + (0.14 + 0.1 * c) * sway * wave(1.75, 0.25),
          pitch: base.pitch - (0.08 + 0.04 * c) + 0.025 * pulse * live,
          roll: 3.8 + 1.6 * c + (2.8 + 5.2 * c) * rock * live,
          lift: -(1.8 + 5.0 * c) * cadence * live,
          sy: 1 - (0.028 + 0.045 * c) * pulse * live,
          sx: 1 + (0.022 + 0.035 * c) * pulse * live,
          squintL: 0.24,
          squintR: 0.24,
          gazeX: reducedMotion ? 0.2 : 0.76 * scan,
          gazeY: reducedMotion ? 0.26 : 0.26 + 0.16 * wave(2.6, 1.0),
          blink: reducedMotion ? 0 : naturalBlink(seed, t * 1.2),
          eyes: { arc: 0, slit: 0 },
          ribbons: 0,
          cage: 0,
          sweep: 0,
          marks: [],
        };
      },
    },
    waiting: {
      id: `evie-waiting${suffix}`,
      pose(ctx: OpenBotPoseContext): OpenBotPoseResult {
        const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
        const breath = 0.5 * (1 - Math.cos((TAU * t) / 3.4));
        return {
          ...base,
          yaw: base.yaw + (0.09 + 0.08 * c) * sway * wave(4.6),
          pitch: base.pitch + 0.05 + 0.035 * breath * live,
          roll: 8.5 + 5.0 * c + (2.2 + 2.0 * c) * wave(4.0, 1.1),
          lift: -(1.2 + 3.2 * c) * breath * live,
          sy: 1 + (0.035 + 0.04 * c) * breath * live,
          sx: 1 - (0.02 + 0.025 * c) * breath * live,
          gazeX: reducedMotion ? 0 : 0.45 * wave(4.2),
          gazeY: -0.14,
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
      id: `evie-done${suffix}`,
      pose(ctx: OpenBotPoseContext): OpenBotPoseResult {
        const { t, reducedMotion, live, sway, wave, base } = ctx;
        const cycle = 1.05;
        const phase = reducedMotion ? 0.5 : (((t % cycle) + cycle) % cycle) / cycle;
        const hop = 4 * phase * (1 - phase);
        const squash = reducedMotion ? 0 : clamp(1 - Math.min(phase, 1 - phase) / 0.16, 0, 1);
        return {
          ...base,
          yaw: base.yaw + (0.12 + 0.08 * c) * sway * wave(cycle * 2, 0.5),
          pitch: base.pitch + 0.06,
          roll: (5.5 + 4.8 * c) * wave(cycle * 2),
          lift: reducedMotion ? 0 : -(3.6 + 6.0 * c) * hop * live,
          sy: 1 - (0.08 + 0.04 * c) * squash * live + (0.04 + 0.03 * c) * hop * live,
          sx: 1 + (0.065 + 0.035 * c) * squash * live - (0.02 + 0.02 * c) * hop * live,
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
      id: `evie-blocked${suffix}`,
      pose(ctx: OpenBotPoseContext): OpenBotPoseResult {
        const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
        return {
          ...base,
          yaw: base.yaw + (0.18 + 0.1 * c) * sway * wave(1.65),
          pitch: base.pitch - (0.1 + 0.04 * c),
          roll: -(6.5 + 4.5 * c) + (2.8 + 2.2 * c) * wave(1.9, 0.7),
          lift: (0.9 + 2.2 * c) * live,
          sy: 0.96 - 0.02 * c,
          sx: 1.03 + 0.02 * c,
          gazeX: reducedMotion ? -0.25 : -0.46 * wave(2.4),
          gazeY: 0.48,
          squintL: 0.16,
          squintR: 0.46,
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
}

/**
 * Pure character-driven OpenBot poses with zero ribbons, cages, or floating billboards.
 * Each state communicates real task status strictly through posture, rhythm, and eyes.
 */
export const EVIE_OPENBOT_POSES: Readonly<
  Record<Exclude<BotAvatarState, "idle">, OpenBotCustomState>
> = buildOpenBotPoses(0, "");

export const EVIE_OPENBOT_COMPACT_POSES: Readonly<
  Record<Exclude<BotAvatarState, "idle">, OpenBotCustomState>
> = buildOpenBotPoses(compactScaleForSize(26), "-compact");

export function resolveOpenBotTaskPose(
  state: Exclude<BotAvatarState, "idle">,
  size?: number,
): OpenBotCustomState {
  return compactScaleForSize(size) >= 0.4
    ? EVIE_OPENBOT_COMPACT_POSES[state]
    : EVIE_OPENBOT_POSES[state];
}

type NonNaturalExpressionId = Exclude<BotAvatarExpressionId, "natural">;

function buildOpenBotIdleExpressions(): Readonly<
  Record<NonNaturalExpressionId, OpenBotCustomState>
> {
  return {
    focus: {
      id: "evie-expr-focus",
      pose(ctx) {
        const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
        const breath = 0.5 * (1 - Math.cos((TAU * t) / 4.2));
        return {
          ...base,
          yaw: base.yaw + 0.05 * sway * wave(6.2),
          pitch: base.pitch - 0.05,
          roll: 0,
          lift: -0.6 * breath * live,
          sy: 1 + 0.012 * breath * live,
          sx: 1 - 0.008 * breath * live,
          gazeX: 0,
          gazeY: 0.06,
          squintL: 0.28,
          squintR: 0.28,
          blink: reducedMotion ? 0 : naturalBlink(seed, t * 0.7),
          eyes: { arc: 0, slit: 0 },
          ribbons: 0,
          cage: 0,
          sweep: 0,
          marks: [],
        };
      },
    },
    curious: {
      id: "evie-expr-curious",
      pose(ctx) {
        const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
        const breath = 0.5 * (1 - Math.cos((TAU * t) / 3.8));
        return {
          ...base,
          yaw: base.yaw + 0.1 + 0.06 * sway * wave(5.4),
          pitch: base.pitch + 0.08,
          roll: -7.5 + 1.8 * wave(4.2) * live,
          lift: -1.1 * breath * live,
          sy: 1 + 0.018 * breath * live,
          sx: 1 - 0.01 * breath * live,
          gazeX: 0.22 + 0.18 * wave(5.2) * live,
          gazeY: -0.26,
          squintL: 0,
          squintR: 0.36,
          blink: reducedMotion ? 0 : naturalBlink(seed, t * 0.8),
          eyes: { arc: 0, slit: 0 },
          ribbons: 0,
          cage: 0,
          sweep: 0,
          marks: [],
        };
      },
    },
    unsure: {
      id: "evie-expr-unsure",
      pose(ctx) {
        const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
        return {
          ...base,
          yaw: base.yaw - 0.08 + 0.05 * sway * wave(5.8),
          pitch: base.pitch - 0.02,
          roll: 6.2 + 1.4 * wave(4.8) * live,
          lift: 0,
          sy: 0.99,
          sx: 1.01,
          gazeX: -0.24 + 0.14 * wave(5.0) * live,
          gazeY: 0.04,
          squintL: 0.44,
          squintR: 0.06,
          blink: reducedMotion ? 0 : naturalBlink(seed, t * 0.75),
          eyes: { arc: 0, slit: 0 },
          ribbons: 0,
          cage: 0,
          sweep: 0,
          marks: [],
        };
      },
    },
    smile: {
      id: "evie-expr-smile",
      pose(ctx) {
        const { t, live, sway, wave, base } = ctx;
        const breath = 0.5 * (1 - Math.cos((TAU * t) / 3.4));
        return {
          ...base,
          yaw: base.yaw + 0.06 * sway * wave(5.0),
          pitch: base.pitch + 0.05,
          roll: 2.4 * wave(4.4) * live,
          lift: -1.4 * breath * live,
          sy: 1 + 0.02 * breath * live,
          sx: 1 - 0.012 * breath * live,
          gazeX: 0,
          gazeY: -0.08,
          squintL: 0,
          squintR: 0,
          blink: 0,
          eyes: { arc: 0.92, slit: 0 },
          ribbons: 0,
          cage: 0,
          sweep: 0,
          marks: [],
        };
      },
    },
    surprise: {
      id: "evie-expr-surprise",
      pose(ctx) {
        const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
        const pulse = 0.5 * (1 - Math.cos((TAU * t) / 3.6));
        return {
          ...base,
          yaw: base.yaw + 0.04 * sway * wave(5.0),
          pitch: base.pitch + 0.07,
          roll: 0,
          lift: -1.8 * pulse * live,
          sy: 1.045 + 0.014 * pulse * live,
          sx: 0.97,
          gazeX: 0,
          gazeY: -0.14,
          squintL: 0,
          squintR: 0,
          blink: reducedMotion ? 0 : naturalBlink(seed, t * 0.5),
          eyes: { arc: 0, slit: 0 },
          ribbons: 0,
          cage: 0,
          sweep: 0,
          marks: [],
        };
      },
    },
    concern: {
      id: "evie-expr-concern",
      pose(ctx) {
        const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
        return {
          ...base,
          yaw: base.yaw + 0.05 * sway * wave(5.6),
          pitch: base.pitch - 0.09,
          roll: -4.2 + 1.2 * wave(4.6) * live,
          lift: 0.5 * live,
          sy: 0.975,
          sx: 1.02,
          gazeX: 0,
          gazeY: 0.28,
          squintL: 0.22,
          squintR: 0.22,
          blink: reducedMotion ? 0 : naturalBlink(seed, t * 0.65),
          eyes: { arc: 0, slit: 0 },
          ribbons: 0,
          cage: 0,
          sweep: 0,
          marks: [],
        };
      },
    },
    firm: {
      id: "evie-expr-firm",
      pose(ctx) {
        const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
        const breath = 0.5 * (1 - Math.cos((TAU * t) / 4.6));
        return {
          ...base,
          yaw: base.yaw + 0.03 * sway * wave(6.6),
          pitch: base.pitch - 0.07,
          roll: 0,
          lift: -0.4 * breath * live,
          sy: 0.99,
          sx: 1.025,
          gazeX: 0,
          gazeY: -0.02,
          squintL: 0.36,
          squintR: 0.36,
          blink: reducedMotion ? 0 : naturalBlink(seed, t * 0.6),
          eyes: { arc: 0, slit: 0 },
          ribbons: 0,
          cage: 0,
          sweep: 0,
          marks: [],
        };
      },
    },
    drowsy: {
      id: "evie-expr-drowsy",
      pose(ctx) {
        const { seed, t, reducedMotion, live, sway, wave, base } = ctx;
        const slowBreath = 0.5 * (1 - Math.cos((TAU * t) / 5.4));
        return {
          ...base,
          yaw: base.yaw - 0.05 + 0.04 * sway * wave(7.0),
          pitch: base.pitch - 0.1,
          roll: 5.5 + 1.6 * wave(5.4) * live,
          lift: 0.9 * (1 - slowBreath) * live,
          sy: 0.96 + 0.02 * slowBreath * live,
          sx: 1.03 - 0.012 * slowBreath * live,
          gazeX: -0.1,
          gazeY: 0.24,
          squintL: 0.56,
          squintR: 0.56,
          blink: reducedMotion ? 0 : naturalBlink(seed, t * 0.45),
          eyes: { arc: 0, slit: 0 },
          ribbons: 0,
          cage: 0,
          sweep: 0,
          marks: [],
        };
      },
    },
  };
}

const EVIE_OPENBOT_IDLE_EXPRESSIONS = buildOpenBotIdleExpressions();

export function resolveOpenBotIdleExpressionPose(
  expression: BotAvatarExpressionId,
  _size?: number,
): OpenBotStateInput {
  if (expression === "natural") return "idle";
  return EVIE_OPENBOT_IDLE_EXPRESSIONS[expression];
}
