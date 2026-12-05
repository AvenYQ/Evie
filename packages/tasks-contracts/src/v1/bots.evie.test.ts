import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { BotAppearance, botAvatarEngineIds } from "./bots.ts";

const decodeAppearance = Schema.decodeUnknownSync(BotAppearance);

describe("Evie dual-engine bot appearance contract", () => {
  it("decodes all supported dual-engine avatar fields alongside legacy appearance fields", () => {
    for (const engine of botAvatarEngineIds) {
      const value = {
        shape: "capsule",
        color: "coral",
        accessory: "none",
        avatarEngine: engine,
        avatarIcon: engine === "grok" ? "cloud" : "cat",
        avatarColor: "#D97757",
      } as const;
      expect(decodeAppearance(value)).toEqual(value);
    }
  });

  it("rejects unknown avatar engines and malformed hex colors", () => {
    const base = { shape: "capsule", color: "blue", accessory: "none" } as const;
    expect(() => decodeAppearance({ ...base, avatarEngine: "invalid-engine" })).toThrow();
    expect(() => decodeAppearance({ ...base, avatarColor: "red" })).toThrow();
    expect(() => decodeAppearance({ ...base, avatarColor: "#12345" })).toThrow();
  });
});
