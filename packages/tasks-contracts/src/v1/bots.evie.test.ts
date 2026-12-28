import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { BotAppearance, botAvatarEngineIds, botAvatarExpressionIds } from "./bots.ts";

const decodeAppearance = Schema.decodeUnknownSync(BotAppearance);

describe("Evie multi-engine bot appearance contract", () => {
  it("decodes all supported avatar engines and resting personality expressions alongside legacy fields", () => {
    for (const engine of botAvatarEngineIds) {
      for (const expression of botAvatarExpressionIds) {
        const value = {
          shape: "capsule",
          color: "coral",
          accessory: "none",
          avatarEngine: engine,
          avatarIcon: engine.startsWith("bloub-") || engine === "grok" ? "cloud" : "cat",
          avatarColor: "#D97757",
          avatarExpression: expression,
        } as const;
        expect(decodeAppearance(value)).toEqual(value);
      }
    }
  });

  it("rejects unknown avatar engines, expressions, and malformed hex colors", () => {
    const base = { shape: "capsule", color: "blue", accessory: "none" } as const;
    expect(() => decodeAppearance({ ...base, avatarEngine: "invalid-engine" })).toThrow();
    expect(() => decodeAppearance({ ...base, avatarExpression: "angry-bird" })).toThrow();
    expect(() => decodeAppearance({ ...base, avatarColor: "red" })).toThrow();
    expect(() => decodeAppearance({ ...base, avatarColor: "#12345" })).toThrow();
  });
});
