import { describe, expect, it } from "vite-plus/test";
import * as BotOrganizationModule from "./botOrganization.ts";
import {
  assignBotToGroup,
  botGroupIdOf,
  createBotGroup,
  deleteBotGroup,
  EMPTY_BOT_ORGANIZATION,
  partitionBots,
  renameBotGroup,
  toggleBotGroupCollapsed,
  togglePinBot,
  type BotGroup,
  type BotOrganizationState,
} from "./botOrganization.ts";

interface FakeBot {
  readonly key: string;
  readonly name: string;
}

const BOTS: ReadonlyArray<FakeBot> = [
  { key: "local:bot-vave", name: "VAVE" },
  { key: "local:bot-review", name: "Reviewer" },
  { key: "local:bot-ops", name: "Ops" },
  { key: "local:bot-research", name: "Research" },
];

describe("Evie bot organization (pinned showcase & custom groups)", () => {
  it("pins, groups, renames, collapses, and partitions bots without duplication", () => {
    let state = EMPTY_BOT_ORGANIZATION;
    state = createBotGroup(state, "VAVE Work", {
      id: "grp-vave",
      initialBotKey: "local:bot-vave",
    });
    state = assignBotToGroup(state, "local:bot-ops", "grp-vave");
    state = createBotGroup(state, "Engineering", {
      id: "grp-eng",
      initialBotKey: "local:bot-review",
    });
    state = togglePinBot(state, "local:bot-vave");

    // Pinned bot moves exclusively into the Pinned stage while keeping its group remembered.
    const partitioned = partitionBots(BOTS, (item) => item.key, state);
    expect(partitioned.pinned.map((item) => item.name)).toEqual(["VAVE"]);
    expect(
      partitioned.groups.map((entry) => [entry.group.name, entry.items.map((b) => b.name)]),
    ).toEqual([
      ["VAVE Work", ["Ops"]],
      ["Engineering", ["Reviewer"]],
    ]);
    expect(partitioned.ungrouped.map((item) => item.name)).toEqual(["Research"]);
    expect(botGroupIdOf(state, "local:bot-vave")).toBe("grp-vave");

    // Unpinning returns the bot smoothly to its saved group.
    state = togglePinBot(state, "local:bot-vave");
    const afterUnpin = partitionBots(BOTS, (item) => item.key, state);
    expect(afterUnpin.pinned).toEqual([]);
    expect(afterUnpin.groups[0]?.items.map((b) => b.name)).toEqual(["VAVE", "Ops"]);

    // Rename, collapse, and delete group cleanly return members to ungrouped.
    state = renameBotGroup(state, "grp-vave", "Cost Reduction");
    state = toggleBotGroupCollapsed(state, "grp-vave");
    expect(state.groups[0]?.name).toBe("Cost Reduction");
    expect(state.groups[0]?.collapsed).toBe(true);

    state = deleteBotGroup(state, "grp-vave");
    const afterDelete = partitionBots(BOTS, (item) => item.key, state);
    expect(afterDelete.groups.map((entry) => entry.group.id)).toEqual(["grp-eng"]);
    expect(afterDelete.ungrouped.map((item) => item.name)).toEqual(["VAVE", "Ops", "Research"]);
  });

  it("RFP-05: preserves untouched forward-compatible extension properties on frozen input states across every exported pure state transformer", () => {
    const topLevelSentinel = Object.freeze({ schemaRevision: 2, syncEpoch: "future-v2" });
    const groupSentinel = Object.freeze({ badge: "custom" });

    const seedGroup = Object.freeze({
      id: "grp-alpha",
      name: "Alpha",
      collapsed: false,
      botKeys: Object.freeze(["local:bot-vave", "local:bot-alpha-2"]),
      __groupExtension: groupSentinel,
    }) as unknown as BotGroup;

    const secondGroup = Object.freeze({
      id: "grp-beta",
      name: "Beta",
      collapsed: true,
      botKeys: Object.freeze(["local:bot-ops"]),
      __groupExtension: groupSentinel,
    }) as unknown as BotGroup;

    const frozenState = Object.freeze({
      pinnedKeys: Object.freeze(["local:bot-review", "local:bot-pinned-2"]),
      groups: Object.freeze([seedGroup, secondGroup]),
      __forwardCompatExtension: topLevelSentinel,
    }) as unknown as BotOrganizationState;

    const pureTransformers: Readonly<
      Record<string, (state: BotOrganizationState) => BotOrganizationState>
    > = {
      togglePinBot: (s) => togglePinBot(s, "local:bot-research"),
      reorderPinnedBots: (s) =>
        BotOrganizationModule.reorderPinnedBots(s, "local:bot-pinned-2", "local:bot-review"),
      reorderBotInGroup: (s) =>
        BotOrganizationModule.reorderBotInGroup(
          s,
          "grp-alpha",
          "local:bot-alpha-2",
          "local:bot-vave",
        ),
      createBotGroup: (s) =>
        createBotGroup(s, "Gamma", { id: "grp-gamma", initialBotKey: "local:bot-vave" }),
      renameBotGroup: (s) => renameBotGroup(s, "grp-alpha", "Alpha Renamed"),
      deleteBotGroup: (s) => deleteBotGroup(s, "grp-beta"),
      toggleBotGroupCollapsed: (s) => toggleBotGroupCollapsed(s, "grp-alpha"),
      assignBotToGroup: (s) => assignBotToGroup(s, "local:bot-research", "grp-alpha"),
    };

    const nonTransformerFunctionExports = new Set([
      "botGroupIdOf",
      "botGroupNameOf",
      "botRoomOrderKey",
      "mergePinnedStageEntries",
      "mergeSidebarBotAndRoomEntries",
      "partitionBots",
      "partitionRooms",
      "reorderOrderedKeys",
      "reorderSidebarBotsAndRooms",
      "resetBotOrganizationCacheForTests",
      "updateBotOrganization",
      "useBotOrganization",
    ]);

    const actualFunctionExports = Object.entries(BotOrganizationModule)
      .filter(([, value]) => typeof value === "function")
      .map(([name]) => name)
      .sort();
    const registeredFunctionExports = [
      ...Object.keys(pureTransformers),
      ...nonTransformerFunctionExports,
    ].sort();

    // Any new pure transformer added to botOrganization.ts must be registered in pureTransformers above.
    expect(actualFunctionExports).toEqual(registeredFunctionExports);

    for (const [name, run] of Object.entries(pureTransformers)) {
      const next = run(frozenState);
      expect(next, `${name} should produce a new state reference`).not.toBe(frozenState);
      expect(
        (next as unknown as Record<string, unknown>).__forwardCompatExtension,
        `${name} must preserve untouched top-level state properties via ...state`,
      ).toBe(topLevelSentinel);

      const survivingAlpha = next.groups.find((group) => group.id === "grp-alpha");
      if (survivingAlpha) {
        expect(
          (survivingAlpha as unknown as Record<string, unknown>).__groupExtension,
          `${name} must preserve untouched group-level extension properties via ...group`,
        ).toBe(groupSentinel);
      }
    }
  });
});
