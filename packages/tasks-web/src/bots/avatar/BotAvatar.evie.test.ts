import { describe, expect, it } from "vite-plus/test";
import { grok, liveFrame, type OpenBotPoseContext } from "../../../vendor/avatarEngines.mjs";
import {
  GROK_SHAPES,
  grokStateForState,
  OPENBOT_SHAPES,
  openBotDefFor,
  openBotStateForState,
} from "./avatarCatalog.ts";
import {
  EVIE_OPENBOT_COMPACT_HOVER_POSE,
  EVIE_OPENBOT_COMPACT_POSES,
  EVIE_OPENBOT_HOVER_POSE,
  EVIE_OPENBOT_POSES,
} from "./openBotPoses.ts";

function makePoseContext(t: number): OpenBotPoseContext {
  const base = {
    yaw: 0,
    pitch: 0,
    roll: 0,
    lift: 0,
    sx: 1,
    sy: 1,
    gazeX: 0,
    gazeY: 0,
    blink: 0,
    squintL: 0,
    squintR: 0,
    eyes: { arc: 0, slit: 0 },
    ribbons: 0,
    cage: 0,
    sweep: 0,
    marks: [] as ReadonlyArray<unknown>,
  };
  return {
    seed: 13,
    time: t,
    t,
    stateAge: t,
    mood: "neutral",
    reducedMotion: false,
    live: 1,
    sway: 1,
    wave: (period: number, phase = 0) => Math.sin((Math.PI * 2 * t) / period + phase),
    base,
    rest: () => ({ ...base }),
  };
}

describe("Evie dual-engine avatar catalog and pure character poses", () => {
  it("renders non-empty SVGs for every curated Grok shape across all 6 states without morph overlays", () => {
    const states = ["idle", "thinking", "working", "waiting", "done", "blocked"] as const;
    // Grok states mapped by Evie must all be pure body/eye animations (no dots/orbit morph overlays).
    expect(grokStateForState("idle")).toBe("idle");
    expect(grokStateForState("thinking")).toBe("curious");
    expect(grokStateForState("working")).toBe("working");
    expect(grokStateForState("waiting")).toBe("listening");
    expect(grokStateForState("done")).toBe("happy");
    expect(grokStateForState("blocked")).toBe("confused");

    for (const shape of GROK_SHAPES) {
      for (const state of states) {
        const svg = grok.renderAvatarSvg({
          id: `test-${shape.id}-${state}`,
          shape: shape.id,
          color: "#4A86E8",
          state: grokStateForState(state),
          size: 96,
          fill: 0.76,
          isStatic: true,
        });
        expect(svg).toContain("<svg");
        expect(svg.length).toBeGreaterThan(250);
      }
    }
  });

  it("resolves valid SVG paths and eye anchors for every Evie Original and OpenBot shape", () => {
    const originals = OPENBOT_SHAPES.filter((shape) => shape.original);
    expect(originals.map((shape) => shape.id)).toEqual(
      expect.arrayContaining([
        "puppy",
        "shiba",
        "duck",
        "panda",
        "fox",
        "owl",
        "whale",
        "octopus",
        "penguin",
        "dino",
        "jade-seal",
        "official-hat",
      ]),
    );
    for (const shape of OPENBOT_SHAPES) {
      const def = openBotDefFor(shape.id);
      expect(def.id).toBe(shape.id);
      expect(def.body.path.length).toBeGreaterThan(20);
      expect(def.eyes.spacing).toBeGreaterThan(0);
      const frame = liveFrame(def, { color: "#4A86E8", state: "idle", size: 96 });
      expect(frame.color.toLowerCase()).toBe("#4a86e8");
    }
  });

  it("produces zero ribbons, cages, sweeps, or floating marks across every OpenBot task state", () => {
    const nonIdleStates = ["thinking", "working", "waiting", "done", "blocked"] as const;
    const def = openBotDefFor("cloud");

    for (const state of nonIdleStates) {
      const customPose = EVIE_OPENBOT_POSES[state];
      expect(openBotStateForState(state)).toBe(customPose);
      for (const sampleTime of [0, 0.35, 1.2, 4.5, 7.6, 12.1]) {
        const result = customPose.pose(makePoseContext(sampleTime));
        expect(result.ribbons).toBe(0);
        expect(result.cage).toBe(0);
        expect(result.sweep).toBe(0);
        expect(result.marks).toEqual([]);
      }
      const frame = liveFrame(def, {
        color: "#8B6CE8",
        state: openBotStateForState(state),
        mood: "neutral",
        size: 96,
      }) as unknown as {
        readonly color: string;
        readonly hasOverlay?: boolean;
      };
      expect(frame.color.toLowerCase()).toBe("#8b6ce8");
      expect(frame.hasOverlay ?? false).toBe(false);
    }

    // Distinct expressive body/eye language per task state.
    const thinkingPose = EVIE_OPENBOT_POSES.thinking.pose(makePoseContext(1.0));
    expect(thinkingPose.gazeY).toBeLessThan(-0.5);
    expect(thinkingPose.squintR).toBeGreaterThan(thinkingPose.squintL ?? 0);

    const workingPose = EVIE_OPENBOT_POSES.working.pose(makePoseContext(0.8));
    expect(workingPose.pitch).toBeLessThan(0);
    expect(workingPose.squintL).toBeGreaterThan(0);

    const waitingPose = EVIE_OPENBOT_POSES.waiting.pose(makePoseContext(0.9));
    expect(waitingPose.roll).toBeGreaterThan(4);
    expect(waitingPose.eyes?.slit).toBe(0);

    const donePose = EVIE_OPENBOT_POSES.done.pose(makePoseContext(0.55));
    expect(donePose.eyes?.arc).toBe(1);
    expect(donePose.lift).toBeLessThan(0);

    const blockedPose = EVIE_OPENBOT_POSES.blocked.pose(makePoseContext(0.7));
    expect(blockedPose.pitch).toBeLessThan(0);
    expect(blockedPose.gazeY).toBeGreaterThan(0.2);
    expect(blockedPose.squintR).toBeGreaterThan(blockedPose.squintL ?? 0);
  });

  it("amplifies compact 26px OpenBot poses and provides a gaze-compatible hover perk-up pose", () => {
    const nonIdleStates = ["thinking", "working", "waiting", "done", "blocked"] as const;

    for (const state of nonIdleStates) {
      const compactPose = openBotStateForState(state, { size: 26 });
      expect(compactPose).toBe(EVIE_OPENBOT_COMPACT_POSES[state]);
      // Hovering a busy bot preserves its task state pose rather than overriding it with idle hover.
      expect(openBotStateForState(state, { size: 26, hovered: true })).toBe(
        EVIE_OPENBOT_COMPACT_POSES[state],
      );
      const sample = EVIE_OPENBOT_COMPACT_POSES[state].pose(makePoseContext(0.35));
      expect(sample.ribbons).toBe(0);
      expect(sample.cage).toBe(0);
      expect(sample.sweep).toBe(0);
      expect(sample.marks).toEqual([]);
    }

    // Compact 26px working bounce and tilt are substantially more legible than large hero scale.
    const largeWorking = EVIE_OPENBOT_POSES.working.pose(makePoseContext(0.145));
    const compactWorking = EVIE_OPENBOT_COMPACT_POSES.working.pose(makePoseContext(0.145));
    expect(Math.abs(compactWorking.lift ?? 0)).toBeGreaterThan(
      Math.abs(largeWorking.lift ?? 0) * 2,
    );

    // Idle hover resolves to dedicated perk-up poses that keep eyes open so pointer gaze works.
    expect(openBotStateForState("idle", { size: 74, hovered: true })).toBe(EVIE_OPENBOT_HOVER_POSE);
    expect(openBotStateForState("idle", { size: 26, hovered: true })).toBe(
      EVIE_OPENBOT_COMPACT_HOVER_POSE,
    );
    const earlyHover = EVIE_OPENBOT_COMPACT_HOVER_POSE.pose({
      ...makePoseContext(0.18),
      stateAge: 0.18,
    });
    const settledHover = EVIE_OPENBOT_COMPACT_HOVER_POSE.pose({
      ...makePoseContext(1.2),
      stateAge: 1.2,
    });
    expect(earlyHover.lift).toBeLessThan(settledHover.lift ?? 0);
    expect(earlyHover.eyes).toEqual({ arc: 0, slit: 0 });
    expect(earlyHover.ribbons).toBe(0);
    expect(earlyHover.marks).toEqual([]);
  });
});
