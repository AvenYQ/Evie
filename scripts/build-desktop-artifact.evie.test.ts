import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { createBuildConfig, resolveDesktopProductName } from "./build-desktop-artifact.ts";

describe("build-desktop-artifact Evie identity", () => {
  it.effect("configures macOS and Linux builds with app.evie.desktop and evie schemes", () =>
    Effect.gen(function* () {
      const macConfig = yield* createBuildConfig(
        "mac",
        "dir",
        "0.1.14-nightly.20261127.1",
        false,
        false,
        undefined,
        undefined,
      );
      assert.equal(macConfig.appId, "app.evie.desktop");
      assert.deepStrictEqual(
        (
          macConfig.mac as {
            protocols: ReadonlyArray<{ name: string; schemes: string[]; role?: string }>;
          }
        ).protocols,
        [
          { name: "Evie", schemes: ["evie", "evie-dev"] },
          { name: "Web site URL", schemes: ["http", "https"], role: "Viewer" },
        ],
      );

      const linuxConfig = yield* createBuildConfig(
        "linux",
        "AppImage",
        "0.1.14",
        false,
        false,
        undefined,
        undefined,
      );
      assert.equal(linuxConfig.appId, "app.evie.desktop");
      assert.nestedPropertyVal(linuxConfig, "linux.executableName", "evie");
      assert.nestedPropertyVal(
        linuxConfig,
        "linux.desktop.entry.StartupWMClass",
        "app.evie.desktop",
      );
      assert.deepStrictEqual(
        (linuxConfig.linux as { protocols: ReadonlyArray<{ name: string; schemes: string[] }> })
          .protocols,
        [{ name: "Evie", schemes: ["evie", "evie-dev"] }],
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("defaults product name to Evie when WEFT_PRODUCT_NAME is unset", () => {
    const previous = process.env.WEFT_PRODUCT_NAME;
    delete process.env.WEFT_PRODUCT_NAME;
    try {
      assert.equal(resolveDesktopProductName("0.1.14"), "Evie");
      assert.equal(resolveDesktopProductName("0.1.14-nightly.20261127.1"), "Evie (Nightly)");
    } finally {
      if (previous !== undefined) {
        process.env.WEFT_PRODUCT_NAME = previous;
      }
    }
  });
});
