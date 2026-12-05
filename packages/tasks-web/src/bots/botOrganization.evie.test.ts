import { describe, expect, it } from "vite-plus/test";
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
});
