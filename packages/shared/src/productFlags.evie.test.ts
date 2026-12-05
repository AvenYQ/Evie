/**
 * Unit tests for shared product flags and capability/shortcut/settings filtering.
 * Adapted from Up.computer (`packages/shared/src/productFlags.test.ts`, MIT License, krl-gr/upcomputer).
 */
import { describe, expect, it } from "vite-plus/test";

import {
  EVIE_PRODUCT_FLAGS,
  EVIE_PRODUCT_SURFACES,
  hiddenProductCapabilities,
  isProductKeybindingCommandShown,
  isProductRightPanelSurfaceShown,
  isProductSettingsSearchItemShown,
  UPSTREAM_PRODUCT_FLAGS,
  UPSTREAM_PRODUCT_SURFACES,
  type ProductFlags,
} from "./productFlags.ts";

const HIDDEN_SAMPLE_FLAGS: ProductFlags = {
  ...UPSTREAM_PRODUCT_FLAGS,
  pullRequests: false,
  pullRequestAgentTools: false,
  terminal: false,
  threadSettlement: false,
  triage: false,
  fleetTrackSwitch: false,
  mobileApp: false,
};

describe("product flags", () => {
  it("hides nothing with upstream's flags and enables Evie adaptive sidebarLayout", () => {
    expect(hiddenProductCapabilities(UPSTREAM_PRODUCT_FLAGS)).toEqual({});
    expect(EVIE_PRODUCT_FLAGS.mcpOAuth).toBe(true);
    expect(EVIE_PRODUCT_SURFACES).toEqual({
      ...UPSTREAM_PRODUCT_SURFACES,
      sidebarLayout: "evie",
    });
    for (const command of ["terminal.toggle", "script.dev.run", "pullRequest.copyNumber"]) {
      expect(isProductKeybindingCommandShown(UPSTREAM_PRODUCT_FLAGS, command)).toBe(true);
    }
    expect(isProductKeybindingCommandShown(UPSTREAM_PRODUCT_FLAGS, "thread.settle")).toBe(true);
    expect(isProductSettingsSearchItemShown(UPSTREAM_PRODUCT_FLAGS, "terminal-font")).toBe(true);
    expect(isProductRightPanelSurfaceShown(UPSTREAM_PRODUCT_FLAGS, "Device")).toBe(true);
  });

  it("turns off the pull request, settlement, triage and npm release capabilities when hidden", () => {
    expect(hiddenProductCapabilities(HIDDEN_SAMPLE_FLAGS)).toEqual({
      pullRequests: false,
      pullRequestChecks: false,
      threadPullRequests: false,
      threadPullRequestWatch: false,
      pullRequestStackActions: false,
      threadPullRequestLinking: false,
      threadSettlement: false,
      threadAutoSettlement: false,
      threadAutoSettleOptOut: false,
      threadAutoSettlementScope: false,
      settledWorktreeCleanup: false,
      triage: false,
      npmReleaseLookup: false,
    });
    expect(
      hiddenProductCapabilities({ ...UPSTREAM_PRODUCT_FLAGS, threadSettlement: false }),
    ).toEqual({
      threadSettlement: false,
      threadAutoSettlement: false,
      threadAutoSettleOptOut: false,
      threadAutoSettlementScope: false,
      settledWorktreeCleanup: false,
    });
  });

  it("drops the keybindings of hidden features only", () => {
    const hidden = ["terminal.toggle", "script.dev.run", "pullRequest.copyNumber"];
    for (const command of [...hidden, "thread.settle"]) {
      expect(isProductKeybindingCommandShown(HIDDEN_SAMPLE_FLAGS, command)).toBe(false);
    }
    for (const command of [
      "thread.copyReference",
      "thread.settleSomething",
      "rightPanel.toggle",
      "terminal.new",
      "terminal.split",
      "terminal.close",
    ]) {
      expect(isProductKeybindingCommandShown(HIDDEN_SAMPLE_FLAGS, command)).toBe(true);
    }
  });

  it("hides every terminal shortcut, the launcher entry and the font without the terminal surface", () => {
    const flags = { ...HIDDEN_SAMPLE_FLAGS, terminalSurface: false };
    for (const command of ["terminal.new", "terminal.split", "terminal.close"]) {
      expect(isProductKeybindingCommandShown(flags, command)).toBe(false);
    }
    expect(isProductRightPanelSurfaceShown(flags, "Terminal")).toBe(false);
    expect(isProductSettingsSearchItemShown(flags, "terminal-font")).toBe(false);
  });

  it("filters settings search items and right-panel launchers by flag", () => {
    expect(isProductSettingsSearchItemShown(HIDDEN_SAMPLE_FLAGS, "terminal-font")).toBe(true);
    for (const id of ["mobile-app", "keep-threads-with-pull-requests"]) {
      expect(isProductSettingsSearchItemShown(HIDDEN_SAMPLE_FLAGS, id)).toBe(false);
    }
    expect(isProductSettingsSearchItemShown(HIDDEN_SAMPLE_FLAGS, "device-hub")).toBe(true);
    expect(
      isProductSettingsSearchItemShown(HIDDEN_SAMPLE_FLAGS, "keybinding-terminal.toggle"),
    ).toBe(false);
    expect(isProductSettingsSearchItemShown(HIDDEN_SAMPLE_FLAGS, "code-font")).toBe(true);
    expect(
      isProductSettingsSearchItemShown(HIDDEN_SAMPLE_FLAGS, "keybinding-rightPanel.toggle"),
    ).toBe(true);
    for (const label of ["Pull request", "Linked items"]) {
      expect(isProductRightPanelSurfaceShown(HIDDEN_SAMPLE_FLAGS, label)).toBe(false);
    }
    for (const label of ["Browser", "Terminal", "Files", "Diff", "Device"]) {
      expect(isProductRightPanelSurfaceShown(HIDDEN_SAMPLE_FLAGS, label)).toBe(true);
    }
  });
});
