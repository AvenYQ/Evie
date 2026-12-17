import * as HostProcess from "@t3tools/shared/HostProcess";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { autoUpdater } from "electron-updater";
import { afterAll, vi } from "vite-plus/test";

// Set __WEFT_APP_NAME__ and stub Electron before importing ElectronUpdater/macSelfUpdate
// so isWeftMacSelfUpdate evaluates to true on macOS just as in packaged Evie builds.
const harness = vi.hoisted(() => {
  const globalRecord = globalThis as Record<string, unknown>;
  const hadAppName = "__WEFT_APP_NAME__" in globalRecord;
  const previousAppName = globalRecord.__WEFT_APP_NAME__;
  globalRecord.__WEFT_APP_NAME__ = "Evie";

  const NodeModule = process.getBuiltinModule("node:module");
  const NodeEvents = process.getBuiltinModule("node:events");
  const require = NodeModule.createRequire(import.meta.url);
  const electronPath = NodeModule.createRequire(require.resolve("electron-updater")).resolve(
    "electron",
  );
  const electronModule = new NodeModule.Module(electronPath);
  electronModule.filename = electronPath;
  electronModule.loaded = true;
  const nativeUpdater = Object.assign(new NodeEvents.EventEmitter(), {
    checkForUpdates: vi.fn(() => {
      throw new Error("Feed URL is not set");
    }),
  });
  electronModule.exports = {
    app: {
      getVersion: () => "0.1.17-nightly.20261216.41034",
      getName: () => "Evie",
      isPackaged: true,
      quit: () => undefined,
      once: () => undefined,
    },
    autoUpdater: nativeUpdater,
  };
  require.cache[electronPath] = electronModule;
  return {
    nativeUpdater,
    restore: () => {
      if (hadAppName) globalRecord.__WEFT_APP_NAME__ = previousAppName;
      else delete globalRecord.__WEFT_APP_NAME__;
    },
  };
});

import * as ElectronUpdater from "../electron/ElectronUpdater.ts";
import { isWeftMacSelfUpdate } from "./macSelfUpdate.ts";

afterAll(() => {
  harness.restore();
});

describe.skipIf(HostProcess.Platform.defaultValue() !== "darwin")(
  "ElectronUpdater Weft macOS self-update",
  () => {
    it.effect(
      "skips Squirrel.Mac prepareInstall when Evie macOS self-update handles installs",
      () =>
        Effect.gen(function* () {
          assert.isTrue(isWeftMacSelfUpdate);
          const updater = yield* ElectronUpdater.ElectronUpdater;
          autoUpdater.logger = null;
          yield* updater.setChannel("nightly");

          harness.nativeUpdater.checkForUpdates.mockClear();
          yield* updater.prepareInstall;

          assert.equal(harness.nativeUpdater.checkForUpdates.mock.calls.length, 0);
        }).pipe(Effect.provide(ElectronUpdater.layer)),
    );
  },
);
