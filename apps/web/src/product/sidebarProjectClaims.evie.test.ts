import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  claimPendingBotWorkspacePath,
  filterPublicProjects,
  getSidebarProjectClaimsSnapshot,
  isBotPrivateWorkspacePath,
  rememberBotPrivateWorkspace,
  resetSidebarProjectClaimsForTests,
  syncBotPrivateWorkspaces,
} from "./sidebarProjectClaims";

const LOCAL = EnvironmentId.make("local");
const REMOTE = EnvironmentId.make("remote");

afterEach(() => {
  resetSidebarProjectClaimsForTests();
});

describe("Evie sidebarProjectClaims (Option A private Bot workspaces)", () => {
  it("detects managed bot-workspaces paths synchronously from scratchWorkspaceRoot", () => {
    const scratch = "/Users/alex/.evie/scratch";
    expect(isBotPrivateWorkspacePath("/Users/alex/.evie/bot-workspaces/Bot-创建师", scratch)).toBe(
      true,
    );
    expect(isBotPrivateWorkspacePath("/Users/alex/.evie/bot-workspaces", scratch)).toBe(false);
    expect(isBotPrivateWorkspacePath("/Users/alex/Desktop/auto-switch", scratch)).toBe(false);
    expect(isBotPrivateWorkspacePath("/Users/alex/.evie/scratch", scratch)).toBe(false);
  });

  it("hides managed, remembered, and in-flight picked private workspaces from public sidebar project lists", () => {
    const configs = new Map([
      [LOCAL, { scratchWorkspaceRoot: "/Users/alex/.evie/scratch" }],
      [REMOTE, { scratchWorkspaceRoot: "/srv/evie/scratch" }],
    ]);

    const projects = [
      {
        environmentId: LOCAL,
        id: ProjectId.make("proj-auto"),
        workspaceRoot: "/Users/alex/Work/auto-switch",
      },
      {
        environmentId: LOCAL,
        id: ProjectId.make("proj-scratch"),
        workspaceRoot: "/Users/alex/.evie/scratch",
      },
      {
        environmentId: LOCAL,
        id: ProjectId.make("proj-managed-bot"),
        workspaceRoot: "/Users/alex/.evie/bot-workspaces/首席幕僚",
      },
      {
        environmentId: LOCAL,
        id: ProjectId.make("proj-custom-bot"),
        workspaceRoot: "/Users/alex/Documents/BotNotes",
      },
      {
        environmentId: REMOTE,
        id: ProjectId.make("proj-remote-bot"),
        workspaceRoot: "/srv/evie/bot-workspaces/VAVE",
      },
    ];

    // Before claiming the custom folder, only managed bot-workspaces folders are hidden.
    expect(
      filterPublicProjects(projects, getSidebarProjectClaimsSnapshot(), configs).map((p) => p.id),
    ).toEqual(["proj-auto", "proj-scratch", "proj-custom-bot"]);

    // While picking a custom local folder, pending path claim prevents any sidebar flash.
    const releasePending = claimPendingBotWorkspacePath(LOCAL, "/Users/alex/Documents/BotNotes/");
    expect(
      filterPublicProjects(projects, getSidebarProjectClaimsSnapshot(), configs).map((p) => p.id),
    ).toEqual(["proj-auto", "proj-scratch"]);

    // Once saved, rememberBotPrivateWorkspace keeps it hidden after releasing pending claim.
    rememberBotPrivateWorkspace(LOCAL, ProjectId.make("proj-custom-bot"));
    releasePending();
    expect(
      filterPublicProjects(projects, getSidebarProjectClaimsSnapshot(), configs).map((p) => p.id),
    ).toEqual(["proj-auto", "proj-scratch"]);

    // Syncing authoritative list from server updates remembered set cleanly.
    syncBotPrivateWorkspaces(LOCAL, []);
    expect(
      filterPublicProjects(projects, getSidebarProjectClaimsSnapshot(), configs).map((p) => p.id),
    ).toEqual(["proj-auto", "proj-scratch", "proj-custom-bot"]);
  });
});
