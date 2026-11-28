import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import * as NodeURL from "node:url";
import { build } from "vite-plus/pack";
import { assert, it } from "vite-plus/test";

import desktopConfig from "../vite.config.ts";

it("keeps lazy Linux imports and worker bundles from executing desktop startup twice", async () => {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-desktop-bundle-"));
  try {
    assert.ok(Array.isArray(desktopConfig.pack));
    // Derive the worker entries from the pack config: a hardcoded list silently breaks the
    // fixture (and this build) whenever a new worker entry is added to the app.
    const workerPack = desktopConfig.pack.find(
      (packConfig) =>
        Array.isArray(packConfig.entry) &&
        packConfig.entry.includes("src/backend/DesktopBackendRecoveryWorker.ts"),
    );
    assert.ok(workerPack !== undefined && Array.isArray(workerPack.entry));
    const workerEntries = workerPack.entry;
    await Promise.all(
      workerEntries.map((entry) =>
        NodeFSP.mkdir(NodePath.dirname(NodePath.join(directory, entry)), { recursive: true }),
      ),
    );
    await Promise.all([
      NodeFSP.writeFile(
        NodePath.join(directory, "src/main.ts"),
        `import { shared } from "./shared.ts";
process.emit("startup", shared.value);
void import("./linux.ts").then(({ result }) => process.emit("ready", result));`,
      ),
      NodeFSP.writeFile(
        NodePath.join(directory, "src/shared.ts"),
        "export const shared = { value: 42 };",
      ),
      NodeFSP.writeFile(
        NodePath.join(directory, "src/linux.ts"),
        'import { shared } from "./shared.ts"; export const result = shared.value + 1;',
      ),
      ...workerEntries.map((entry) => {
        const sharedImport = NodePath.relative(NodePath.dirname(entry), "src/shared.ts")
          .split(NodePath.sep)
          .join("/");
        return NodeFSP.writeFile(
          NodePath.join(directory, entry),
          `import { shared } from "${sharedImport.startsWith(".") ? sharedImport : `./${sharedImport}`}"; process.emit("worker", shared.value);`,
        );
      }),
    ]);
    const fixtureEntries = new Set(["src/main.ts", ...workerEntries]);
    for (const packConfig of desktopConfig.pack) {
      if (!Array.isArray(packConfig.entry)) continue;
      if (!packConfig.entry.some((entry) => fixtureEntries.has(entry))) continue;
      await build({
        ...packConfig,
        config: false,
        cwd: directory,
        tsconfig: false,
        sourcemap: false,
        onSuccess: undefined,
        logLevel: "silent",
      });
    }

    const outputDirectory = NodePath.join(directory, "dist-electron");
    const filenames = (await NodeFSP.readdir(outputDirectory, { recursive: true })).filter(
      (filename) => filename.endsWith(".cjs"),
    );
    const sources = new Map(
      await Promise.all(
        filenames.map(async (filename) => {
          const path = NodePath.join(outputDirectory, filename);
          return [path, await NodeFSP.readFile(path, "utf8")];
        }),
      ),
    );
    const modules = new Map();
    const startups = [];
    const workers = [];
    const ready = Promise.withResolvers();
    const load = (filename, cacheModule = true) => {
      const cached = modules.get(filename);
      if (cached) return cached.exports;
      const module = { exports: {} };
      if (cacheModule) modules.set(filename, module);
      const source = sources.get(filename);
      assert.ok(source, `Missing bundle: ${filename}`);
      NodeVM.runInNewContext(source, {
        exports: module.exports,
        module,
        require: (specifier) => load(NodePath.resolve(NodePath.dirname(filename), specifier)),
        process: {
          emit: (event, value) => {
            if (event === "startup") startups.push(value);
            if (event === "worker") workers.push(value);
            if (event === "ready") ready.resolve(value);
          },
        },
      });
      return module.exports;
    };

    load(NodePath.join(outputDirectory, "main.cjs"), false);
    assert.equal(await ready.promise, 43);
    assert.deepEqual(startups, [42]);
    for (const entry of workerEntries) {
      load(NodePath.join(outputDirectory, entry.replace(/^src\//, "").replace(/\.ts$/, ".cjs")));
    }
    assert.deepEqual(
      workers,
      workerEntries.map(() => 42),
    );
    assert.deepEqual(startups, [42]);
  } finally {
    await NodeFSP.rm(directory, { recursive: true, force: true });
  }
});

it("loads the emitted packaged boot entry and backend cache preload", async () => {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-desktop-boot-"));
  try {
    const entries = ["src/boot.ts", "src/compileCache.ts"];
    assert.ok(Array.isArray(desktopConfig.pack));
    for (const packConfig of desktopConfig.pack) {
      if (!Array.isArray(packConfig.entry)) continue;
      if (!packConfig.entry.some((entry) => entries.includes(entry))) continue;
      await build({
        ...packConfig,
        entry: packConfig.entry.map((entry) =>
          NodeURL.fileURLToPath(new URL(`../${entry}`, import.meta.url)),
        ),
        outDir: NodePath.join(directory, "dist-electron"),
        config: false,
        cwd: directory,
        tsconfig: false,
        sourcemap: false,
        onSuccess: undefined,
        logLevel: "silent",
      });
    }
    const outputDirectory = NodePath.join(directory, "dist-electron");
    const fixture = `console.log(require('node:module').getCompileCacheDir() ? 'cached' : 'uncached');`;
    await NodeFSP.writeFile(NodePath.join(outputDirectory, "main.cjs"), fixture);
    await NodeFSP.writeFile(
      NodePath.join(outputDirectory, "backend.mjs"),
      `import { getCompileCacheDir } from 'node:module'; console.log(getCompileCacheDir() ? 'cached' : 'uncached');`,
    );
    for (const disabled of [false, true]) {
      for (const args of [
        [NodePath.join(outputDirectory, "boot.cjs")],
        [
          "--require",
          NodePath.join(outputDirectory, "compileCache.cjs"),
          NodePath.join(outputDirectory, "backend.mjs"),
        ],
      ]) {
        const child = NodeChildProcess.spawnSync(process.execPath, args, {
          encoding: "utf8",
          env: {
            ...process.env,
            HOME: directory,
            USERPROFILE: directory,
            APPDATA: directory,
            XDG_CONFIG_HOME: directory,
            APPIMAGE: "",
            NODE_COMPILE_CACHE: undefined,
            NODE_DISABLE_COMPILE_CACHE: disabled ? "1" : undefined,
            XDG_CACHE_HOME: directory,
            TMPDIR: directory,
            TEMP: directory,
            TMP: directory,
          },
        });
        assert.equal(child.status, 0, child.stderr);
        assert.equal(child.stdout.trim(), disabled ? "uncached" : "cached");
      }
    }
    // Exercise the real boot bundle before compileCache, main or Electron can write.
    const home = NodePath.join(directory, "blocked-home");
    const source = NodePath.join(home, ".t3");
    const gpu = NodePath.join(source, "GPUCache");
    await NodeFSP.mkdir(gpu, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(gpu, "keep"), "official");
    for (const appData of [home, NodePath.join(home, "Library", "Application Support")]) {
      await NodeFSP.mkdir(appData, { recursive: true });
      await NodeFSP.symlink(source, NodePath.join(appData, "Evie"), "junction");
    }
    await NodeFSP.mkdir(NodePath.join(directory, "node_modules", "electron"), { recursive: true });
    await NodeFSP.writeFile(
      NodePath.join(directory, "node_modules", "electron", "index.js"),
      "exports.dialog = {showErrorBox: (_, message) => console.log(message)}; exports.app = {exit: code => process.exit(code)};",
    );
    const cache = NodePath.join(home, "cache");
    const blocked = NodeChildProcess.spawnSync(
      process.execPath,
      [NodePath.join(outputDirectory, "boot.cjs")],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          APPDATA: home,
          XDG_CONFIG_HOME: home,
          TMPDIR: cache,
          TEMP: cache,
          TMP: cache,
          XDG_CACHE_HOME: cache,
          NODE_COMPILE_CACHE: undefined,
        },
      },
    );
    assert.equal(blocked.status, 1, blocked.stderr);
    assert.include(blocked.stdout, "T3 Code");
    assert.equal(await NodeFSP.readFile(NodePath.join(gpu, "keep"), "utf8"), "official");
    assert.deepEqual(await NodeFSP.readdir(source), ["GPUCache"]);
    assert.notInclude(await NodeFSP.readdir(home), "cache");
  } finally {
    await NodeFSP.rm(directory, { recursive: true, force: true });
  }
});
