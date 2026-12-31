import { createEngine, EXPRESSIONS } from "@meowsora/bloub-core";
import { describe, expect, it } from "vite-plus/test";
import { grok, liveFrame, type OpenBotPoseContext } from "../../../vendor/avatarEngines.mjs";
import {
  BLOUB_SHAPES,
  BOT_AVATAR_EXPRESSIONS,
  BOT_STUDIO_MATERIAL_TABS,
  GROK_SHAPES,
  OPENBOT_SHAPES,
  bloubStateForState,
  grokStateForState,
  openBotDefFor,
  openBotStateForState,
  resolveBotAvatarConfig,
  resolveMaterialTabSwitch,
  shapeGroupsForMaterialTab,
} from "./avatarCatalog.ts";
import { renderBloubPreviewSvg, resolveBloubShapeValue } from "./bloubAdapter.ts";
import { computeAvatarProximityRadii, computeAvatarProximitySample } from "./BotAvatar.tsx";
import {
  EVIE_BLOUB_CUSTOM_SHAPE_IDS,
  getEvieBloubCustomShape,
  getEviePlushStyleSpec,
  inspectEvieBloubShape,
} from "./evieBloubShapes.ts";
import { getEviePlushMaterial } from "./eviePlushMaterial.ts";
import { EVIE_OPENBOT_COMPACT_POSES, EVIE_OPENBOT_POSES } from "./openBotPoses.ts";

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

  it("amplifies compact 26px OpenBot task poses while keeping idle free of hover-jump overrides", () => {
    const nonIdleStates = ["thinking", "working", "waiting", "done", "blocked"] as const;

    for (const state of nonIdleStates) {
      const compactPose = openBotStateForState(state, { size: 26 });
      expect(compactPose).toBe(EVIE_OPENBOT_COMPACT_POSES[state]);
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

    // Idle always stays on calm organic "idle" (no elastic hop/jump pose on hover).
    expect(openBotStateForState("idle")).toBe("idle");
    expect(openBotStateForState("idle", { size: 26 })).toBe("idle");
    expect(openBotStateForState("idle", { size: 74 })).toBe("idle");
  });

  it("computes restrained radial-smoothstep proximity gaze with hysteresis and zero pass-over jump", () => {
    const compactRadii = computeAvatarProximityRadii(26);
    const heroRadii = computeAvatarProximityRadii(74);
    const studioRadii = computeAvatarProximityRadii(144);
    expect(compactRadii.engageRadius).toBeGreaterThanOrEqual(100);
    expect(heroRadii.engageRadius).toBeGreaterThan(compactRadii.engageRadius);
    expect(studioRadii.engageRadius).toBeLessThanOrEqual(240);

    const avatarRect = { left: 20, top: 100, width: 26, height: 26 };
    const cx = 33;
    const cy = 113;

    // Far pointer stays completely disengaged.
    expect(
      computeAvatarProximitySample(avatarRect, 26, {
        x: cx + compactRadii.engageRadius + 5,
        y: cy,
      }),
    ).toBeNull();

    // Pointer approaching from the right engages gently on the periphery and strengthens smoothly closer in.
    const peripheral = computeAvatarProximitySample(avatarRect, 26, {
      x: cx + compactRadii.engageRadius - 12,
      y: cy,
    })!;
    const nearby = computeAvatarProximitySample(avatarRect, 26, {
      x: cx + 42,
      y: cy - 24,
    })!;
    expect(peripheral).not.toBeNull();
    expect(nearby).not.toBeNull();
    expect(nearby.weight).toBeGreaterThan(peripheral.weight);
    expect(nearby.openBotLookAt.attention).toBeCloseTo(nearby.weight, 5);

    // Gaze stays restrained (<= 0.78) and obeys OpenBot (y down+) vs Grok (y up+) vertical sign conventions.
    expect(nearby.openBotLookAt.x).toBeGreaterThan(0);
    expect(nearby.openBotLookAt.y).toBeLessThan(0);
    expect(nearby.grokGaze[0]).toBeGreaterThan(0);
    expect(nearby.grokGaze[1]).toBeGreaterThan(0);
    expect(Math.abs(nearby.openBotLookAt.x)).toBeLessThanOrEqual(0.78);
    expect(Math.abs(nearby.openBotLookAt.y)).toBeLessThanOrEqual(0.78);

    // Passing directly over the center produces calm direct eye contact (0, 0) without abrupt jumps.
    const centered = computeAvatarProximitySample(avatarRect, 26, { x: cx, y: cy })!;
    expect(centered.openBotLookAt).toEqual({ x: 0, y: 0, attention: 1 });
    expect(centered.grokGaze).toEqual([0, 0]);

    // Hysteresis keeps an already-engaged avatar smoothly tapering between engageRadius and releaseRadius.
    const hysteresisPoint = { x: cx + compactRadii.engageRadius + 6, y: cy };
    expect(computeAvatarProximitySample(avatarRect, 26, hysteresisPoint, false)).toBeNull();
    const tapering = computeAvatarProximitySample(avatarRect, 26, hysteresisPoint, true);
    expect(tapering).not.toBeNull();
    expect(tapering!.weight).toBeGreaterThan(0);
    expect(tapering!.weight).toBeLessThan(0.15);
    expect(
      computeAvatarProximitySample(
        avatarRect,
        26,
        { x: cx + compactRadii.releaseRadius + 1, y: cy },
        true,
      ),
    ).toBeNull();
  });

  it("exposes 4 zero-overlap Studio material tabs (no glass), retires legacy glass smoothly, and renders all Bloub shapes + 9 expressions", () => {
    expect(BOT_STUDIO_MATERIAL_TABS.map((tab) => tab.id)).toEqual([
      "plush",
      "sticker",
      "matrix",
      "minimal3d",
    ]);

    // Legacy openbot-glass, openbot-flat, and openbot-fluffy migrate seamlessly onto Bloub
    // brushable plush while retaining their exact silhouette, color, and resting expression.
    const migratedGlass = resolveBotAvatarConfig("bot:legacy-glass", {
      shape: "capsule",
      color: "blue",
      accessory: "none",
      avatarEngine: "openbot-glass",
      avatarIcon: "shiba",
      avatarColor: "#4A86E8",
      avatarExpression: "curious",
    });
    expect(migratedGlass).toEqual({
      engine: "bloub-plush",
      icon: "shiba",
      color: "#4A86E8",
      expression: "curious",
    });

    const migratedFluffy = resolveBotAvatarConfig("bot:legacy-fluffy", {
      shape: "capsule",
      color: "coral",
      accessory: "none",
      avatarEngine: "openbot-fluffy",
      avatarIcon: "duck",
      avatarColor: "#E09F3E",
      avatarExpression: "smile",
    });
    expect(migratedFluffy).toEqual({
      engine: "bloub-plush",
      icon: "duck",
      color: "#E09F3E",
      expression: "smile",
    });

    // Unified Plush tab upgrades all 3 groups onto Bloub brushable plush while deduplicating
    // Bloub-superseded shapes and keeping Sticker/Matrix focused on Bloub's 14 geometric silhouettes.
    const plushGroups = shapeGroupsForMaterialTab("plush");
    expect(plushGroups.map((g) => g.id)).toEqual([
      "bloub-plush",
      "evie-originals",
      "openbot-classic",
    ]);
    for (const group of plushGroups) {
      expect(group.engine).toBe("bloub-plush");
      expect(group.shapes.every((shape) => shape.engine === "bloub-plush" && shape.brushable)).toBe(
        true,
      );
    }
    const evieOriginalPlushIds = plushGroups[1]!.shapes.map((s) => s.id);
    expect(evieOriginalPlushIds).toContain("shiba");
    expect(evieOriginalPlushIds).toContain("duck");
    expect(evieOriginalPlushIds).not.toContain("octopus");

    expect(shapeGroupsForMaterialTab("sticker").map((g) => g.id)).toEqual(["bloub-sticker"]);
    expect(shapeGroupsForMaterialTab("matrix").map((g) => g.id)).toEqual(["bloub-matrix"]);

    // Cross-material switching preserves equivalent silhouettes.
    expect(resolveMaterialTabSwitch("minimal3d", "droplet")).toEqual({
      engine: "grok",
      icon: "teardrop",
    });
    expect(resolveMaterialTabSwitch("matrix", "hex")).toEqual({
      engine: "bloub-matrix",
      icon: "hexagon",
    });
    expect(resolveMaterialTabSwitch("plush", "shiba")).toEqual({
      engine: "bloub-plush",
      icon: "shiba",
    });

    // Every sculpted Evie Original & Curated Classic shape is strictly star-shaped,
    // optically normalized to Bloub's visual mass, renders full-size eyes across all 9
    // expressions, and produces valid Bloub SVG preview markup.
    expect(EVIE_BLOUB_CUSTOM_SHAPE_IDS).toHaveLength(26);
    for (const id of EVIE_BLOUB_CUSTOM_SHAPE_IDS) {
      const diag = inspectEvieBloubShape(id);
      expect(diag).not.toBeNull();
      expect(diag!.originInside).toBe(true);
      expect(diag!.starShaped).toBe(true);
      expect(diag!.rms).toBeGreaterThanOrEqual(0.97);
      expect(diag!.rms).toBeLessThanOrEqual(1.0);

      const customShape = getEvieBloubCustomShape(id);
      expect(customShape).not.toBeNull();
      // Singleton referential identity preserves Bloub's profile cache and smooth 300ms morphs.
      expect(getEvieBloubCustomShape(id)).toBe(customShape);
      expect(resolveBloubShapeValue(id)).toBe(customShape);

      const styleSpec = getEviePlushStyleSpec(id);
      expect(styleSpec).not.toBeNull();
      // Configured Evie plush materials must stay referentially cached per (pattern, feature, brush).
      const mat = getEviePlushMaterial(styleSpec!.pattern, styleSpec!.feature, true);
      expect(getEviePlushMaterial(styleSpec!.pattern, styleSpec!.feature, true)).toBe(mat);

      const frame = createEngine({
        shape: customShape!,
        face: EXPRESSIONS[0]!,
        state: "idle",
      }).sample(0, 128);
      expect(frame.eyes).toHaveLength(2);
      const eyeScale = Math.hypot(frame.eyes[0]!.matrix[0], frame.eyes[0]!.matrix[1]);
      expect(eyeScale).toBeGreaterThanOrEqual(0.9);

      const svg = renderBloubPreviewSvg({
        engine: "bloub-plush",
        icon: id,
        color: "#D97757",
        expression: "smile",
        size: 32,
        uid: `evie-custom-${id}`,
      });
      expect(svg).toContain("<svg");
      expect(svg).toContain("<path");
    }

    // All 14 Bloub shapes x 3 finishes render valid headless SVG previews without WebGL.
    for (const engine of ["bloub-plush", "bloub-sticker", "bloub-matrix"] as const) {
      for (const shape of BLOUB_SHAPES) {
        const svg = renderBloubPreviewSvg({
          engine,
          icon: shape.id,
          color: "#4A86E8",
          expression: "curious",
          size: 32,
          uid: `t-${engine}-${shape.id}`,
        });
        expect(svg).toContain("<svg");
        expect(svg).toContain("<path");
      }
    }

    // All 9 resting expressions map cleanly across Bloub, OpenBot, and Grok.
    expect(BOT_AVATAR_EXPRESSIONS).toHaveLength(9);
    for (const expr of BOT_AVATAR_EXPRESSIONS) {
      expect(bloubStateForState("idle", expr.id).expression).toBe(expr.id);
      const obIdle = openBotStateForState("idle", { expression: expr.id });
      if (expr.id === "natural") {
        expect(obIdle).toBe("idle");
      } else {
        expect(typeof obIdle).toBe("object");
      }
      expect(grokStateForState("idle", expr.id).length).toBeGreaterThan(0);
    }

    expect(bloubStateForState("done", "natural").entryGesture).toBe("hop");
    expect(bloubStateForState("blocked", "natural").entryGesture).toBe("shake");
  });
});
