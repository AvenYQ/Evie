import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as DesktopCliShim from "../app/DesktopCliShim.ts";
import { resolveLinuxDesktopEntryName } from "../app/DesktopEarlyElectronStartup.ts";
import { APP_BASE_NAME } from "../app/DesktopEnvironment.ts";
import { resolveDesktopBaseDir } from "../app/DesktopStatePaths.ts";
import { resolveUserDataPath } from "../app/DesktopUserData.ts";
import {
  getDesktopLinkScheme,
  getDesktopOrigin,
  getDesktopScheme,
} from "../electron/ElectronProtocol.ts";
import { applyEvieStartupEnvironment } from "./evieStartupEnv.ts";

describe("Desktop Evie identity", () => {
  it("aliases EVIE_HOME to T3CODE_HOME and keeps explicit T3CODE_HOME when EVIE_HOME is unset", () => {
    const evieEnv: NodeJS.ProcessEnv = { EVIE_HOME: "/tmp/evie-custom" };
    applyEvieStartupEnvironment(evieEnv);
    assert.equal(evieEnv.T3CODE_HOME, "/tmp/evie-custom");

    const t3Env: NodeJS.ProcessEnv = { T3CODE_HOME: "/tmp/t3-explicit" };
    applyEvieStartupEnvironment(t3Env);
    assert.equal(t3Env.T3CODE_HOME, "/tmp/t3-explicit");
  });

  it("defaults desktop baseDir to ~/.evie and respects explicit T3CODE_HOME", () => {
    const joinPath = (...segments: string[]) => segments.join("/");
    assert.equal(
      resolveDesktopBaseDir({ homeDirectory: "/Users/test", joinPath, t3Home: Option.none() }),
      "/Users/test/.evie",
    );
    assert.equal(
      resolveDesktopBaseDir({
        homeDirectory: "/Users/test",
        joinPath,
        t3Home: Option.some("/tmp/isolated"),
      }),
      "/tmp/isolated",
    );
  });

  it.effect("isolates Electron userData to Evie / Evie (Dev)", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const prod = yield* resolveUserDataPath({
        appDataDirectory: "/Users/test/Library/Application Support",
        isDevelopment: false,
        platform: "darwin",
      });
      const dev = yield* resolveUserDataPath({
        appDataDirectory: "/Users/test/Library/Application Support",
        isDevelopment: true,
        platform: "darwin",
      });
      assert.equal(prod, path.join("/Users/test/Library/Application Support", "Evie"));
      assert.equal(dev, path.join("/Users/test/Library/Application Support", "Evie (Dev)"));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("uses Evie branding, schemes, Linux desktop entries, and CLI shim command", () => {
    assert.equal(APP_BASE_NAME, "Evie");
    // The window keeps T3 Code's origin: T3 Connect sign-in refuses any other. OS links are Evie's.
    assert.equal(getDesktopScheme(false), "t3code");
    assert.equal(getDesktopScheme(true), "t3code-dev");
    assert.equal(getDesktopOrigin(false), "t3code://app");
    assert.equal(getDesktopOrigin(true), "t3code-dev://app");
    assert.equal(getDesktopLinkScheme(false), "evie");
    assert.equal(getDesktopLinkScheme(true), "evie-dev");
    assert.equal(resolveLinuxDesktopEntryName(false), "app.evie.desktop.desktop");
    assert.equal(resolveLinuxDesktopEntryName(true), "app.evie.desktop.dev.desktop");
    assert.include(DesktopCliShim.MARKER, "Evie");
    assert.include(DesktopCliShim.MARKER, "evie");
  });
});
