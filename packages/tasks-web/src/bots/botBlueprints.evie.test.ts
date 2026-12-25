import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import {
  BOT_BLUEPRINT_CATEGORIES,
  BOT_BLUEPRINTS,
  resolveDefaultBlankBotProjectId,
  resolveDefaultProjectIdForBlueprint,
} from "./botBlueprints.ts";

describe("Evie Bot Marketplace blueprints", () => {
  it("leads with Bot Builder as the #1 featured hero meta-bot wired to bot_create", () => {
    const first = BOT_BLUEPRINTS[0];
    expect(first).toBeDefined();
    expect(first?.id).toBe("bot-builder");
    expect(first?.featuredHero).toBe(true);
    expect(first?.workspacePreference).toBe("sandbox");
    expect(first?.instructions).toContain("bot_create");
    expect(first?.instructions).toContain("bot_update");
    expect(first?.instructions).toContain("agent_search");
    expect(first?.instructions).toContain("createPrivateWorkspace");
  });

  it("picks General sandbox for blank/general bots and real projects for project-bound bots", () => {
    const autoProject = ProjectId.make("proj-auto");
    const scratchProject = ProjectId.make("proj-scratch");
    const privateWorkspace = ProjectId.make("proj-private");
    const options = [
      { id: autoProject },
      { id: privateWorkspace, isPrivateBotWorkspace: true },
      { id: scratchProject, isScratch: true },
    ];

    expect(resolveDefaultBlankBotProjectId(options)).toBe(scratchProject);

    const botBuilder = BOT_BLUEPRINTS.find((item) => item.id === "bot-builder")!;
    const vaveExpert = BOT_BLUEPRINTS.find((item) => item.id === "vave-cost-expert")!;
    expect(resolveDefaultProjectIdForBlueprint(botBuilder, options)).toBe(scratchProject);
    expect(resolveDefaultProjectIdForBlueprint(vaveExpert, options)).toBe(autoProject);

    // Falls back cleanly to sandbox when user has no real projects yet.
    expect(
      resolveDefaultProjectIdForBlueprint(vaveExpert, [{ id: scratchProject, isScratch: true }]),
    ).toBe(scratchProject);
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
