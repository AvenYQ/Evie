import { describe, expect, it } from "vite-plus/test";
import { grok } from "../../../vendor/avatarEngines.mjs";
import { GROK_SHAPES, grokStateForState, OPENBOT_SHAPES, openBotDefFor } from "./avatarCatalog.ts";

describe("Evie dual-engine avatar catalog and Grok rendering", () => {
  it("renders non-empty SVGs for every curated Grok shape across all 6 states", () => {
    const states = ["idle", "thinking", "working", "waiting", "done", "blocked"] as const;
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

  it("resolves valid SVG paths and eye anchors for every curated OpenBot shape", () => {
    for (const shape of OPENBOT_SHAPES) {
      const def = openBotDefFor(shape.id);
      expect(def.id).toBe(shape.id);
      expect(def.body.path.length).toBeGreaterThan(20);
      expect(def.eyes.spacing).toBeGreaterThan(0);
    }
  });
});
