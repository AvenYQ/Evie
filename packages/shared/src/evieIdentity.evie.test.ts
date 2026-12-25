import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

import { codexAuthHandoffUrl, readCodexAuthHandoff } from "./codexAuthHandoff.ts";
import { resolveWorktreeT3Home } from "./devHome.ts";
import { applyEvieEnvAliases } from "./evieEnv.ts";
import {
  EVIE_APP_ID,
  EVIE_BACKEND_RECOVERY_DIR_NAME,
  EVIE_BOOT_SERVICE_LAUNCHD_LABEL,
  EVIE_BOOT_SERVICE_NAME,
  EVIE_CLI_COMMAND,
  EVIE_COMPILE_CACHE_DIR_NAME,
  EVIE_DEVELOPMENT_APP_ID,
  EVIE_DEVELOPMENT_LINUX_DESKTOP_ENTRY_NAME,
  EVIE_DEVELOPMENT_PROTOCOL_SCHEME,
  EVIE_DEVELOPMENT_USER_DATA_DIR_NAME,
  EVIE_EXECUTABLE_NAME,
  EVIE_HOME_DIRECTORY_NAME,
  EVIE_LINUX_DESKTOP_ENTRY_NAME,
  EVIE_LINUX_DESKTOP_WM_CLASS,
  EVIE_PRODUCT_NAME,
  EVIE_PROTOCOL_SCHEME,
  EVIE_UPDATE_REPOSITORY,
  EVIE_USER_DATA_DIR_NAME,
} from "./evieIdentity.ts";
import {
  EVIE_PRODUCT_FLAGS,
  EVIE_PRODUCT_SURFACES,
  UPSTREAM_PRODUCT_FLAGS,
  UPSTREAM_PRODUCT_SURFACES,
  hiddenProductCapabilities,
  isProductKeybindingCommandShown,
  isProductRightPanelSurfaceShown,
  isProductSettingsSearchItemShown,
} from "./productFlags.ts";
import { promptLinkAppPath, promptLinkDeepLink } from "./promptLinks.ts";
import { providerAuthReturnUrl } from "./providerAuthReturnUrl.ts";
import { buildPairingAppLink, readPairingAppLink } from "./remote.ts";

describe("evieIdentity", () => {
  it("exposes consistent Evie single-source-of-truth identity values", () => {
    assert.equal(EVIE_PRODUCT_NAME, "Evie");
    assert.equal(EVIE_APP_ID, "app.evie.desktop");
    assert.equal(EVIE_DEVELOPMENT_APP_ID, "app.evie.desktop.dev");
    assert.equal(EVIE_LINUX_DESKTOP_WM_CLASS, "app.evie.desktop");
    assert.equal(EVIE_LINUX_DESKTOP_ENTRY_NAME, "app.evie.desktop.desktop");
    assert.equal(EVIE_DEVELOPMENT_LINUX_DESKTOP_ENTRY_NAME, "app.evie.desktop.dev.desktop");
    assert.equal(EVIE_USER_DATA_DIR_NAME, "Evie");
    assert.equal(EVIE_DEVELOPMENT_USER_DATA_DIR_NAME, "Evie (Dev)");
    assert.equal(EVIE_PROTOCOL_SCHEME, "evie");
    assert.equal(EVIE_DEVELOPMENT_PROTOCOL_SCHEME, "evie-dev");
    assert.equal(EVIE_EXECUTABLE_NAME, "evie");
    assert.equal(EVIE_CLI_COMMAND, "evie");
    assert.equal(EVIE_HOME_DIRECTORY_NAME, ".evie");
    assert.equal(EVIE_BACKEND_RECOVERY_DIR_NAME, "evie-backend-recovery");
    assert.equal(EVIE_COMPILE_CACHE_DIR_NAME, "evie");
    assert.equal(EVIE_BOOT_SERVICE_NAME, "evie");
    assert.equal(EVIE_BOOT_SERVICE_LAUNCHD_LABEL, "app.evie.desktop.service");
    assert.equal(EVIE_UPDATE_REPOSITORY, "AvenYQ/Evie");
  });
});

describe("evieEnv", () => {
  it("aliases EVIE_* to T3CODE_* while preserving explicit T3CODE_* when EVIE_* is unset", () => {
    const envWithExplicitT3: Record<string, string | undefined> = {
      T3CODE_HOME: "/tmp/explicit-t3-home",
      OTHER_VAR: "keep",
    };
    applyEvieEnvAliases(envWithExplicitT3);
    assert.equal(envWithExplicitT3.T3CODE_HOME, "/tmp/explicit-t3-home");
    assert.equal(envWithExplicitT3.OTHER_VAR, "keep");

    const envWithEvieOnly: Record<string, string | undefined> = {
      EVIE_HOME: "/tmp/evie-home",
      EVIE_PORT: "4123",
      EVIE_EMPTY: undefined,
    };
    applyEvieEnvAliases(envWithEvieOnly);
    assert.equal(envWithEvieOnly.T3CODE_HOME, "/tmp/evie-home");
    assert.equal(envWithEvieOnly.T3CODE_PORT, "4123");
    assert.isUndefined(envWithEvieOnly.T3CODE_EMPTY);

    const envWithBoth: Record<string, string | undefined> = {
      T3CODE_HOME: "/tmp/t3-home",
      EVIE_HOME: "/tmp/evie-wins",
    };
    applyEvieEnvAliases(envWithBoth);
    assert.equal(envWithBoth.T3CODE_HOME, "/tmp/evie-wins");
  });
});

describe("productFlags", () => {
  it("keeps Evie product flags aligned with upstream while enabling Evie adaptive sidebarLayout", () => {
    assert.deepStrictEqual(EVIE_PRODUCT_FLAGS, UPSTREAM_PRODUCT_FLAGS);
    assert.deepStrictEqual(EVIE_PRODUCT_SURFACES, {
      ...UPSTREAM_PRODUCT_SURFACES,
      sidebarLayout: "evie",
    });
    assert.deepStrictEqual(hiddenProductCapabilities(EVIE_PRODUCT_FLAGS), {});
    assert.isTrue(isProductKeybindingCommandShown(EVIE_PRODUCT_FLAGS, "pullRequest.open"));
    assert.isTrue(isProductSettingsSearchItemShown(EVIE_PRODUCT_FLAGS, "mobile-app"));
    assert.isTrue(isProductRightPanelSurfaceShown(EVIE_PRODUCT_FLAGS, "Terminal"));
  });

  it("hides capabilities, keybindings, settings search items, and surfaces for disabled flags", () => {
    const flags = { ...UPSTREAM_PRODUCT_FLAGS, pullRequests: false, triage: false };
    assert.deepStrictEqual(hiddenProductCapabilities(flags), {
      pullRequests: false,
      pullRequestChecks: false,
      threadPullRequests: false,
      threadPullRequestWatch: false,
      pullRequestStackActions: false,
      threadPullRequestLinking: false,
      triage: false,
    });
    assert.isFalse(isProductKeybindingCommandShown(flags, "pullRequest.merge"));
    assert.isFalse(isProductSettingsSearchItemShown(flags, "keybinding-pullRequest.merge"));
    assert.isFalse(isProductRightPanelSurfaceShown(flags, "Pull request"));
  });
});

describe("Evie protocol and worktree helpers", () => {
  it("uses evie / evie-dev schemes for auth return URLs and preserves https://app.t3.codes", () => {
    assert.equal(providerAuthReturnUrl("evie://app/welcome"), "evie://app/welcome");
    assert.equal(providerAuthReturnUrl("evie-dev://app/settings"), "evie-dev://app/settings");
    assert.equal(
      providerAuthReturnUrl("https://app.t3.codes/welcome"),
      "https://app.t3.codes/welcome",
    );
    // The desktop window's own origin (kept for T3 Connect sign-in) is a valid return too.
    assert.equal(providerAuthReturnUrl("t3code://app/welcome"), "t3code://app/welcome");
    assert.isUndefined(providerAuthReturnUrl("other://app/welcome"));
  });

  it("round-trips codex auth handoff URLs with evie / evie-dev schemes", () => {
    const handoff = {
      authorizationUrl:
        "https://auth.openai.com/api/accounts/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback&state=state_1234567890abcd&response_type=code&code_challenge_method=S256&code_challenge=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ&client_id=dynamic_agent_client",
      returnUrl: "evie://app/welcome",
      environmentId: EnvironmentId.make("env-1"),
      instanceId: ProviderInstanceId.make("codex-default"),
      flowId: "flow-1",
    };
    const prodUrl = codexAuthHandoffUrl(handoff, false);
    assert.isTrue(prodUrl.startsWith("evie://auth/codex?"));
    assert.deepStrictEqual(readCodexAuthHandoff(prodUrl, false), handoff);
    assert.isUndefined(readCodexAuthHandoff(prodUrl, true));

    const devUrl = codexAuthHandoffUrl(handoff, true);
    assert.isTrue(devUrl.startsWith("evie-dev://auth/codex?"));
    assert.deepStrictEqual(readCodexAuthHandoff(devUrl, true), handoff);
  });

  it("handles evie prompt links and dual-protocol pairing links", () => {
    assert.equal(promptLinkDeepLink("/new?prompt=hi"), "evie://new?prompt=hi");
    assert.equal(promptLinkAppPath("evie://new?prompt=hi"), "/new?prompt=hi");
    assert.equal(promptLinkAppPath("evie-dev://new?prompt=hi"), "/new?prompt=hi");
    assert.isNull(promptLinkAppPath("t3code://new?prompt=hi"));

    const pairingUrl = "https://example.com/pair#token=abc";
    const built = buildPairingAppLink(pairingUrl);
    assert.isTrue(built.startsWith("t3code://pair?"));
    assert.equal(readPairingAppLink(built), pairingUrl);
    assert.equal(
      readPairingAppLink(`evie://pair?pairingUrl=${encodeURIComponent(pairingUrl)}`),
      pairingUrl,
    );
  });

  it.effect("resolves linked worktree dev home under .evie", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "evie-dev-home-" });
      yield* fs.writeFileString(
        path.join(root, ".git"),
        "gitdir: /repo/.git/worktrees/feature-branch\n",
      );
      const resolved = yield* resolveWorktreeT3Home(root);
      assert.equal(resolved, path.join(root, ".evie"));
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
