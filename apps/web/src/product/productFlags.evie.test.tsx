/**
 * Unit tests for web product flag hooks (keybindings, settings search, surfaces, thread copy target).
 * Adapted from Up.computer (`apps/web/src/product/productFlags.test.tsx`, MIT License, krl-gr/upcomputer).
 */
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  DEFAULT_RESOLVED_KEYBINDINGS,
  mergeWithDefaultKeybindings,
} from "@t3tools/shared/keybindings";
import type { ProductFlags, ProductSurfaces } from "@t3tools/shared/productFlags";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { filterAvailableSettingsSearchItems } from "../components/settings/settingsSearch";
import {
  isProductFeatureShown,
  isProductKeybindingShown,
  isProductSettingsSearchItemVisible,
  isSettingsPathShown,
  productSurface,
  resolveProductThreadReferenceCopyTarget,
  terminalCommandTarget,
  withoutHiddenProductKeybindings,
  withoutHiddenProductSurfaces,
} from "./productFlags";

const product = vi.hoisted(() => ({
  flagsOverride: null as Partial<ProductFlags> | null,
  surfacesOverride: null as Partial<ProductSurfaces> | null,
}));

vi.mock("./productEntry", async () => {
  const { composeExperimentalWebFeatures } = await import("./WebProduct");
  const { UPSTREAM_PRODUCT_FLAGS, UPSTREAM_PRODUCT_SURFACES } =
    await import("@t3tools/shared/productFlags");
  return {
    WEB_PRODUCT: {
      ...composeExperimentalWebFeatures([]),
      get flags() {
        return { ...UPSTREAM_PRODUCT_FLAGS, ...product.flagsOverride };
      },
      get surfaces() {
        return { ...UPSTREAM_PRODUCT_SURFACES, ...product.surfacesOverride };
      },
    },
  };
});

afterEach(() => {
  product.flagsOverride = null;
  product.surfacesOverride = null;
});

describe("web product flag hooks", () => {
  it("keeps every upstream entry point with upstream defaults", () => {
    expect(isProductFeatureShown("terminal")).toBe(true);
    expect(isSettingsPathShown("/settings/devices")).toBe(true);
    expect(productSurface("sidebarProjects")).toBe("upstream");
    expect(withoutHiddenProductKeybindings(DEFAULT_RESOLVED_KEYBINDINGS)).toEqual(
      DEFAULT_RESOLVED_KEYBINDINGS,
    );
    expect(
      withoutHiddenProductSurfaces([
        { label: "Browser" },
        { label: "Pull request" },
        { label: "Linked items" },
      ]),
    ).toEqual([{ label: "Browser" }, { label: "Pull request" }, { label: "Linked items" }]);
  });

  it("drops hidden features' keybindings and right-panel surfaces", () => {
    product.flagsOverride = {
      pullRequests: false,
      terminal: false,
      threadSettlement: false,
      devices: false,
    };

    const commands = withoutHiddenProductKeybindings(mergeWithDefaultKeybindings([])).map(
      (binding) => binding.command,
    );
    expect(commands).not.toContain("terminal.toggle");
    expect(commands).not.toContain("pullRequest.copyNumber");
    expect(commands).not.toContain("thread.settle");
    expect(commands).toEqual(expect.arrayContaining(["rightPanel.toggle", "thread.copyReference"]));
    expect(isProductKeybindingShown("script.dev.run")).toBe(false);
    expect(isSettingsPathShown("/settings/devices")).toBe(false);
    expect(isSettingsPathShown("/settings/general")).toBe(true);

    expect(
      withoutHiddenProductSurfaces([
        { label: "Browser" },
        { label: "Terminal" },
        { label: "Pull request" },
        { label: "Linked items" },
        { label: "Device" },
      ]).map((item) => item.label),
    ).toEqual(["Browser", "Terminal"]);
  });

  it("routes terminal shortcuts according to drawer and right-panel flags", () => {
    expect(terminalCommandTarget(null)).toBe("drawer");
    expect(terminalCommandTarget("right-panel")).toBe("right-panel");

    product.flagsOverride = { terminal: false, terminalSurface: true };
    expect(terminalCommandTarget(null)).toBe("right-panel");
    expect(terminalCommandTarget("drawer")).toBe("right-panel");

    product.flagsOverride = { terminal: true, terminalSurface: false };
    expect(terminalCommandTarget("right-panel")).toBe("drawer");

    product.flagsOverride = { terminal: false, terminalSurface: false };
    expect(terminalCommandTarget(null)).toBeNull();
    expect(terminalCommandTarget("right-panel")).toBeNull();
  });

  it("filters hidden features' settings from settings search", () => {
    const all = filterAvailableSettingsSearchItems({
      hasCloudPublicConfig: true,
      hasEnvironment: true,
      hasProviderSettingsEnvironment: true,
      canManageLocalBackend: true,
      isWslSettingsRowVisible: true,
      hasThreadAutoSettlement: true,
    });

    product.flagsOverride = {
      pullRequests: false,
      terminal: false,
      threadSettlement: false,
      mobileApp: false,
    };

    const hidden = all
      .filter((item) => !isProductSettingsSearchItemVisible(item))
      .map((item) => item.id);

    expect(hidden).toEqual(
      expect.arrayContaining([
        "pull-request-merge-method",
        "pull-request-routing",
        "auto-settle-inactive-threads",
        "auto-settle-merged-threads",
        "days-before-auto-settle",
        "keybinding-terminal.toggle",
        "keybinding-pullRequest.copyNumber",
        "keybinding-thread.settle",
        "remove-agent-credits-on-merge",
        "review-guides",
        "review-guide-model",
        "review-guide-instructions",
        "pull-request-links-open-in-app",
        "keep-threads-with-pull-requests",
        "mobile-app",
      ]),
    );
    expect(all.find((item) => item.id === "code-font")).toBeDefined();
    expect(isProductSettingsSearchItemVisible({ id: "code-font" })).toBe(true);
    expect(isProductSettingsSearchItemVisible({ id: "issues-page" })).toBe(false);

    product.flagsOverride = { issues: false };
    expect(isProductSettingsSearchItemVisible({ id: "issues-page" })).toBe(true);
  });

  it("copies the thread link, not an agent-linked PR, while pull requests are hidden", () => {
    const copyTarget = () =>
      resolveProductThreadReferenceCopyTarget({
        threadRef: { environmentId: EnvironmentId.make("env-1"), threadId: ThreadId.make("t-1") },
        title: "Fix the login flow",
        openPanelPullRequestUrl: undefined,
        pullRequests: [],
        linkedPullRequestUrl: "https://github.com/acme/app/pull/7",
      });
    expect(copyTarget()?.kind).toBe("pull-request");

    product.flagsOverride = { pullRequests: false };
    expect(copyTarget()).toMatchObject({ kind: "thread", successTitle: "Thread copied" });
  });

  it("reads surface variants lazily from WEB_PRODUCT", () => {
    expect(productSurface("sidebarProjects")).toBe("upstream");
    product.surfacesOverride = { sidebarProjects: "evie" };
    expect(productSurface("sidebarProjects")).toBe("evie");
  });
});
