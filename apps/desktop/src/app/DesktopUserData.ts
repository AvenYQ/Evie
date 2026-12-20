// Evie intentionally no longer copies "Local State" from the official t3code profile: its Electron
// profile is isolated from T3 Code's, including the Windows safeStorage keys that file holds.
import {
  EVIE_DEVELOPMENT_USER_DATA_DIR_NAME,
  EVIE_USER_DATA_DIR_NAME,
} from "@t3tools/shared/evieIdentity";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

export const resolveUserDataPath = Effect.fn("desktop.userData.resolveUserDataPath")(
  function* (input: {
    readonly appDataDirectory: string;
    readonly userDataDirectoryOverride?: string | undefined;
    readonly isDevelopment: boolean;
    readonly platform: NodeJS.Platform;
  }) {
    const path = yield* Path.Path;
    if (input.isDevelopment && input.userDataDirectoryOverride !== undefined) {
      return path.resolve(input.userDataDirectoryOverride);
    }
    // Evie keeps its Electron profile isolated from official T3 Code profiles on every OS.
    const directoryName = input.isDevelopment
      ? EVIE_DEVELOPMENT_USER_DATA_DIR_NAME
      : EVIE_USER_DATA_DIR_NAME;
    return path.join(input.appDataDirectory, directoryName);
  },
);

const GPU_CACHE_DIRECTORIES = [
  "GPUCache",
  "GrShaderCache",
  "ShaderCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "GPUPersistentCache",
];

// Keyed on Electron, not Chromium: Electron patches ship Chromium backports under the same Chrome version.
export const clearStaleGpuCaches = Effect.fn("desktop.userData.clearStaleGpuCaches")(
  function* (input: { readonly userDataPath: string; readonly electronVersion: string }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const markerPath = path.join(input.userDataPath, "gpu-cache-electron-version");
    const cachedVersion = yield* fs.readFileString(markerPath).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.undefined,
      ),
    );
    if (cachedVersion?.trim() === input.electronVersion) return;
    for (const name of GPU_CACHE_DIRECTORIES) {
      yield* fs.remove(path.join(input.userDataPath, name), { recursive: true, force: true });
    }
    yield* fs.makeDirectory(input.userDataPath, { recursive: true });
    // Write a fresh file and rename it over the marker: rename replaces the directory entry, so a
    // marker that is a hard link or symlink into another profile is never written through.
    const tempPath = `${markerPath}.${process.pid}.tmp`;
    yield* fs.writeFileString(tempPath, input.electronVersion);
    yield* fs.rename(tempPath, markerPath);
  },
  (effect, input) =>
    effect.pipe(
      Effect.catch((error) =>
        Effect.logWarning("could not clear stale GPU caches", {
          userDataPath: input.userDataPath,
          electronVersion: input.electronVersion,
          error: error.message,
        }),
      ),
    ),
);
