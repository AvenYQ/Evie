import { describe, expect, it } from "vite-plus/test";
import { BOT_BLUEPRINT_CATEGORIES, BOT_BLUEPRINTS } from "./botBlueprints.ts";

describe("Evie Bot Marketplace blueprints", () => {
  it("leads with Bot Builder as the #1 featured hero meta-bot wired to bot_create", () => {
    const first = BOT_BLUEPRINTS[0];
    expect(first).toBeDefined();
    expect(first?.id).toBe("bot-builder");
    expect(first?.featuredHero).toBe(true);
    expect(first?.instructions).toContain("bot_create");
    expect(first?.instructions).toContain("bot_update");
    expect(first?.instructions).toContain("agent_search");
  });

  it("provides rich unique Chinese blueprints across every marketplace category", () => {
    expect(BOT_BLUEPRINTS.length).toBeGreaterThanOrEqual(12);
    const ids = new Set(BOT_BLUEPRINTS.map((item) => item.id));
    expect(ids.size).toBe(BOT_BLUEPRINTS.length);

    for (const category of BOT_BLUEPRINT_CATEGORIES) {
      const count = BOT_BLUEPRINTS.filter((item) => item.category === category.id).length;
      expect(count, `category ${category.id} should have templates`).toBeGreaterThanOrEqual(2);
    }

    for (const blueprint of BOT_BLUEPRINTS) {
      expect(blueprint.color).toMatch(/^#[0-9a-fA-F]{6}$/);
      // Every built-in blueprint uses Chinese naming & role copy (no untranslated English role strings).
      expect(blueprint.name).toMatch(/[\u4e00-\u9fff]/);
      expect(blueprint.role).toMatch(/[\u4e00-\u9fff]/);
      expect(blueprint.tagline).toMatch(/[\u4e00-\u9fff]/);
      expect(blueprint.instructions.length).toBeGreaterThan(60);
    }
  });
});
