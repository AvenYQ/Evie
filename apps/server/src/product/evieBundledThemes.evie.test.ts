import { EnvironmentThemeFile } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as EnvironmentTheme from "../environmentTheme.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { EVIE_BUNDLED_THEMES, EvieBundledThemesLive } from "./evieBundledThemes.ts";

const encodeThemeFile = Schema.encodeSync(Schema.fromJsonString(EnvironmentThemeFile));

const CUSTOM_OVERRIDE: EnvironmentThemeFile = {
  version: 1,
  name: "Evie Craft Override",
  appearance: "light",
  colors: { canvas: "#fafafa", accent: "#111111" },
};

describe("evie bundled themes", () => {
  it("bundles the 6 custom Evie themes without redundant t3-classic and declares signature tokens", () => {
    const ids = EVIE_BUNDLED_THEMES.map((theme) => theme.id);
    assert.deepEqual(ids, [
      "dune-dunes",
      "dune-garden",
      "dune-halftone",
      "dune-plotter-tide",
      "evie",
      "evie-craft",
    ]);
    assert.notInclude(ids, "t3-classic");

    const byId = new Map(EVIE_BUNDLED_THEMES.map((theme) => [theme.id, theme]));
    for (const theme of EVIE_BUNDLED_THEMES) {
      assert.isDefined(theme.css);
      assert.isAbove(theme.css.length, 0);
      assert.include(theme.css, "--weft-suggestion-style:");
    }
    assert.include(byId.get("dune-garden")?.css ?? "", "--weft-tick-color: #5d7a4a");
    assert.include(byId.get("dune-garden")?.css ?? "", "--weft-suggestion-style: botanical");
    assert.include(byId.get("dune-plotter-tide")?.css ?? "", "--weft-tick-color: #5b6b8c");
    assert.include(byId.get("dune-plotter-tide")?.css ?? "", "--weft-suggestion-style: blueprint");
    assert.include(byId.get("dune-halftone")?.css ?? "", "--weft-tick-color: #3f62a0");
    assert.include(byId.get("dune-halftone")?.css ?? "", "--weft-suggestion-style: halftone");
    assert.include(byId.get("dune-dunes")?.css ?? "", "--weft-tick-color: #c8573a");
    assert.include(byId.get("dune-dunes")?.css ?? "", "--weft-suggestion-style: dunes");
    assert.include(byId.get("evie")?.css ?? "", "--weft-suggestion-style: stardust");
    assert.include(byId.get("evie")?.css ?? "", "--evie-card-radius: 9px;");
    assert.include(byId.get("evie-craft")?.css ?? "", "--weft-tick-color: #242426");
    assert.include(byId.get("evie-craft")?.css ?? "", "--weft-suggestion-style: craft");
  });

  it.effect(
    "serves bundled themes from an empty userdata themes directory and lets disk files override them",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "evie-bundled-themes-" });

        const serviceLayer = EnvironmentTheme.layer.pipe(
          Layer.provide(EvieBundledThemesLive),
          Layer.provideMerge(ServerConfig.layerTest(process.cwd(), baseDir)),
          Layer.provideMerge(
            Layer.mock(ServerSettingsService)({
              updateSettings: () => Effect.succeed(DEFAULT_SERVER_SETTINGS),
            }),
          ),
          Layer.provide(Layer.succeed(FileSystem.FileSystem, fs)),
        );

        yield* Effect.gen(function* () {
          const service = yield* EnvironmentTheme.EnvironmentThemeService;
          const { environmentThemesDir } = yield* ServerConfig.ServerConfig;

          const initial = yield* service.current;
          assert.deepEqual(
            initial.map((theme) => theme.id),
            EVIE_BUNDLED_THEMES.map((theme) => theme.id),
          );

          const overridePath = path.join(environmentThemesDir, "evie-craft.json");
          yield* fs.writeFileString(overridePath, encodeThemeFile(CUSTOM_OVERRIDE));
          const overridden = yield* service.current;
          assert.equal(
            overridden.find((theme) => theme.id === "evie-craft")?.name,
            "Evie Craft Override",
          );

          yield* fs.remove(overridePath);
          const restored = yield* service.current;
          assert.equal(restored.find((theme) => theme.id === "evie-craft")?.name, "Evie 工艺");
        }).pipe(Effect.provide(serviceLayer));
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
