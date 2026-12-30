import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as DesktopShellEnvironment from "../shell/DesktopShellEnvironment.ts";
import * as DesktopWslEnvironment from "../wsl/DesktopWslEnvironment.ts";
import * as DesktopWslServerTree from "../wsl/DesktopWslServerTree.ts";
import * as DesktopBackendConfiguration from "./DesktopBackendConfiguration.ts";
import * as DesktopServerExposure from "./DesktopServerExposure.ts";

const layerShellEnvironment = (prepared = true) =>
  Layer.succeed(DesktopShellEnvironment.DesktopShellEnvironment, {
    installIntoProcess: Effect.succeed(prepared),
    awaitDiscovery: Effect.succeed(prepared),
    awaitUserShellDiscovery: Effect.succeed(prepared),
    discoveryFinished: Effect.succeed(true),
    updates: Stream.empty,
  });

const layerServerExposure = Layer.succeed(DesktopServerExposure.DesktopServerExposure, {
  getState: Effect.die("unexpected getState"),
  backendConfig: Effect.succeed({
    port: 4888,
    bindHost: "0.0.0.0",
    httpBaseUrl: new URL("http://127.0.0.1:4888"),
    tailscaleServeEnabled: true,
    tailscaleServePort: 8443,
  }),
  configureFromSettings: () => Effect.die("unexpected configureFromSettings"),
  setMode: () => Effect.die("unexpected setMode"),
  setTailscaleServeEnabled: () => Effect.die("unexpected setTailscaleServeEnabled"),
  disableRetiredTailscaleServe: Effect.void,
  getAdvertisedEndpoints: Effect.succeed([]),
} satisfies DesktopServerExposure.DesktopServerExposure["Service"]);

interface WslHarnessInput {
  readonly devServerUrl?: string;
  readonly loginShellT3Home?: string | null;
}

const withWslHarness = <A, E, R>(
  input: WslHarnessInput,
  effect: Effect.Effect<
    A,
    E,
    R | DesktopBackendConfiguration.DesktopBackendConfiguration | FileSystem.FileSystem | Path.Path
  >,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({
      prefix: "evie-wsl-backend-config-test-",
    });
    const mountedAppRoot = "/mnt/c/app.asar.unpacked";
    const mountedRoot = path.join(baseDir, "app.asar.unpacked");
    yield* fileSystem.makeDirectory(path.join(mountedRoot, "apps/server/dist"), {
      recursive: true,
    });
    yield* fileSystem.writeFileString(path.join(mountedRoot, "apps/server/dist/bin.mjs"), "");

    return yield* effect.pipe(
      Effect.provide(
        DesktopBackendConfiguration.layer.pipe(
          Layer.provide(layerShellEnvironment()),
          Layer.provide(DesktopState.layer),
          Layer.provideMerge(layerServerExposure),
          Layer.provideMerge(DesktopAppSettings.layerTest()),
          Layer.provideMerge(
            DesktopWslServerTree.layerTest({ result: { ok: true, root: mountedRoot } }),
          ),
          Layer.provideMerge(
            DesktopWslEnvironment.layerTest({
              isAvailable: true,
              distros: [{ name: "Ubuntu", isDefault: true, version: 2 }],
              windowsToWslPath: () => Option.some(mountedAppRoot),
              getDistroIp: () => Option.some("172.27.0.99"),
              probeRuntime: () => ({
                ok: true,
                resolvedPath: "/usr/bin:/bin",
                t3Home: input.loginShellT3Home ?? null,
              }),
              ensureNodePty: () => ({
                ok: true,
                nodePath: "/usr/bin/node",
                resolvedPath: "/usr/bin:/bin",
                t3Home: input.loginShellT3Home ?? null,
              }),
            }),
          ),
          Layer.provideMerge(
            DesktopEnvironment.layer({
              dirname: path.join(baseDir, "apps/desktop/src"),
              homeDirectory: baseDir,
              platform: "win32",
              processArch: "x64",
              appVersion: "1.2.3",
              appPath: baseDir,
              isPackaged: true,
              resourcesPath: baseDir,
              runningUnderArm64Translation: false,
            }).pipe(
              Layer.provide(
                Layer.mergeAll(
                  NodeServices.layer,
                  NodeCrypto.layer,
                  DesktopConfig.layerTest({
                    T3CODE_HOME: baseDir,
                    T3CODE_PORT: "9999",
                    T3CODE_MODE: "desktop",
                    VITE_DEV_SERVER_URL: input.devServerUrl,
                  }),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

describe("WSL backend Evie identity", () => {
  it.effect("keeps the official ~/.t3 home instead of the Evie home", () =>
    withWslHarness(
      {},
      Effect.gen(function* () {
        const configuration = yield* DesktopBackendConfiguration.DesktopBackendConfiguration;
        const config = yield* configuration.resolveWsl({ port: 5000, distro: "Ubuntu" });

        // The distro's runtime cache lives under ~/.t3, so its server must resolve the same home.
        assert.equal(config.bootstrap.t3Home, "~/.t3");
        assert.isUndefined(config.wslT3Home);
        assert.notInclude(config.args.join(" "), "/.evie/");
        assert.isTrue(Option.isNone(config.preflightFailure));
      }),
    ),
  );

  it.effect("keeps dev state under the ~/.t3 home without an explicit --base-dir", () =>
    withWslHarness(
      { devServerUrl: "http://127.0.0.1:5733" },
      Effect.gen(function* () {
        const configuration = yield* DesktopBackendConfiguration.DesktopBackendConfiguration;
        const config = yield* configuration.resolveWsl({ port: 5000, distro: "Ubuntu" });

        assert.equal(config.bootstrap.t3Home, "~/.t3");
        assert.include(config.args, "--dev-url");
        // An explicit --base-dir would move dev state from ~/.t3/dev to ~/.t3/userdata.
        assert.notInclude(config.args, "--base-dir");
      }),
    ),
  );

  it.effect("lets a login shell T3CODE_HOME outrank the envelope home", () =>
    withWslHarness(
      { loginShellT3Home: "/home/test/.config/t3" },
      Effect.gen(function* () {
        const configuration = yield* DesktopBackendConfiguration.DesktopBackendConfiguration;
        const config = yield* configuration.resolveWsl({ port: 5000, distro: "Ubuntu" });

        // The server resolves flags, then T3CODE_HOME, then the envelope, so the export wins.
        assert.include(config.args, "T3CODE_HOME=/home/test/.config/t3");
      }),
    ),
  );
});
