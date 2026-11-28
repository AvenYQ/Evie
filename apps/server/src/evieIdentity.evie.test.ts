import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import {
  BOOT_SERVICE_LAUNCHD_LABEL,
  BOOT_SERVICE_PLIST_FILE,
  BOOT_SERVICE_UNIT_FILE,
} from "./cloud/bootService.ts";
import { deriveServerPaths } from "./config.ts";
import { DESKTOP_RENDERER_ORIGINS } from "./httpCors.ts";
import { resolveBaseDir } from "./os-jank.ts";
import { productName } from "./productName.ts";

describe("Server Evie identity", () => {
  it("uses Evie origins, product name, and boot service identifiers", () => {
    // The window keeps T3 Code's origin: T3 Connect sign-in refuses any other.
    assert.deepStrictEqual(DESKTOP_RENDERER_ORIGINS, ["t3code://app", "t3code-dev://app"]);
    assert.equal(productName, "Evie");
    assert.equal(BOOT_SERVICE_UNIT_FILE, "evie.service");
    assert.equal(BOOT_SERVICE_LAUNCHD_LABEL, "app.evie.desktop.service");
    assert.equal(BOOT_SERVICE_PLIST_FILE, "app.evie.desktop.service.plist");
  });

  it.effect("defaults baseDir to ~/.evie while honoring explicit overrides", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const defaultDir = yield* resolveBaseDir(undefined);
      const overrideDir = yield* resolveBaseDir("/tmp/custom-home");
      assert.equal(defaultDir, path.join("/Users/test", ".evie"));
      assert.equal(overrideDir, path.resolve("/tmp/custom-home"));
    }).pipe(
      Effect.provide(
        Layer.mergeAll(NodeServices.layer, Layer.succeed(HostProcess.HomeDirectory, "/Users/test")),
      ),
    ),
  );

  it.effect("resolves the WSL desktop's ~/.t3 home and keeps its dev state under dev/", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      // The WSL backend names the official home in the desktop bootstrap envelope.
      const baseDir = yield* resolveBaseDir("~/.t3");
      assert.equal(baseDir, path.join("/Users/test", ".t3"));
      const paths = yield* deriveServerPaths(baseDir, new URL("http://127.0.0.1:5733"));
      assert.equal(paths.stateDir, path.join("/Users/test", ".t3", "dev"));
      assert.equal(paths.dbPath, path.join("/Users/test", ".t3", "dev", "statev2.sqlite"));
    }).pipe(
      Effect.provide(
        Layer.mergeAll(NodeServices.layer, Layer.succeed(HostProcess.HomeDirectory, "/Users/test")),
      ),
    ),
  );
});
