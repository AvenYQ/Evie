// oxlint-disable effecttsgo/node-builtin-import -- Pre-ready filesystem checks and SQLite ownership run before desktop services exist.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  EVIE_LEGACY_T3_HOME_DIRECTORY_NAME,
  EVIE_HOME_DIRECTORY_NAME,
  EVIE_DEVELOPMENT_USER_DATA_DIR_NAME,
  EVIE_USER_DATA_DIR_NAME,
} from "@t3tools/shared/evieIdentity";

export const stagePrefix = ".evie-import-";
export const stageOwner = ".evie-import-owner";
export const exists = (path: string) =>
  NodeFS.lstatSync(path, { throwIfNoEntry: false }) !== undefined;

function startupBlocked(message: string) {
  return Object.assign(new Error(message), { code: "EVIE_STARTUP_BLOCKED" });
}

// Resolve dangling links too: mkdir through a dangling link must never create an official path.
export function canonical(path: string, seen = new Set<string>()): string {
  try {
    return NodeFS.realpathSync.native(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ELOOP" || seen.has(path)) {
      throw startupBlocked(
        `Evie 数据路径存在循环软链接，请先修复后再启动。\nSymlink cycle at ${path}`,
      );
    }
    if (code !== "ENOENT") throw error;
    seen.add(path);
    if (NodeFS.lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
      return canonical(NodePath.resolve(NodePath.dirname(path), NodeFS.readlinkSync(path)), seen);
    }
    const parent = NodePath.dirname(path);
    if (parent === path) return path;
    return NodePath.join(canonical(parent, seen), NodePath.basename(path));
  }
}

export function within(root: string, path: string) {
  const relative = NodePath.relative(root, path);
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${NodePath.sep}`) &&
      !NodePath.isAbsolute(relative))
  );
}

// Never walk large user repositories or downloaded tool trees on every launch,
// while still checking whether those top-level directories themselves symlink into ~/.t3.
const nonRecursiveRootEntries = new Set(["worktrees", "projects", "scratch", "tools", "caches"]);

function checkDestinationPaths(baseDir: string, homeDirectory: string, recursive = true) {
  const official = canonical(NodePath.join(homeDirectory, EVIE_LEGACY_T3_HOME_DIRECTORY_NAME));
  const seen = new Set<string>();
  function visit(path: string, depth: number, descend: boolean) {
    const resolved = canonical(path);
    if (within(official, resolved) || within(resolved, official)) {
      throw startupBlocked(
        `Evie 数据路径指向 T3 Code 数据目录。请先调整链接，再启动 Evie。\nEvie data path overlaps T3 Code data: ${path} → ${resolved}`,
      );
    }
    if (!descend || seen.has(resolved)) return;
    seen.add(resolved);
    if (!NodeFS.statSync(resolved, { throwIfNoEntry: false })?.isDirectory()) return;
    for (const entry of NodeFS.readdirSync(resolved, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const child = NodePath.join(resolved, entry.name);
      visit(child, depth + 1, depth !== 0 || !nonRecursiveRootEntries.has(entry.name));
    }
  }
  visit(baseDir, 0, recursive);
}

export function stageNames(home: string) {
  return NodeFS.readdirSync(home).filter((name) => name.startsWith(stagePrefix));
}

export function assertSafeEviePaths(input: {
  homeDirectory: string;
  baseDir: string;
  stateDir?: string;
  appDataDirectory: string;
  isDevelopment: boolean;
}) {
  const home = input.homeDirectory;
  const base = NodePath.join(home, EVIE_HOME_DIRECTORY_NAME);
  const extraState =
    input.stateDir !== NodePath.join(input.baseDir, "userdata") ? input.stateDir : undefined;
  for (const path of new Set([base, input.baseDir, extraState].filter((x) => x !== undefined))) {
    checkDestinationPaths(path, home);
  }
  for (const name of [EVIE_USER_DATA_DIR_NAME, EVIE_DEVELOPMENT_USER_DATA_DIR_NAME]) {
    checkDestinationPaths(
      NodePath.join(input.appDataDirectory, name),
      home,
      name ===
        (input.isDevelopment ? EVIE_DEVELOPMENT_USER_DATA_DIR_NAME : EVIE_USER_DATA_DIR_NAME),
    );
  }
  for (const name of stageNames(home))
    checkDestinationPaths(NodePath.join(home, name), home, false);
}

export function desktopAppDataDirectory(
  home: string,
  platform: NodeJS.Platform,
  appData: string | undefined,
  xdg: string | undefined,
) {
  if (platform === "win32") return appData?.trim() || NodePath.join(home, "AppData", "Roaming");
  if (platform === "darwin") return NodePath.join(home, "Library", "Application Support");
  return xdg?.trim() || NodePath.join(home, ".config");
}

// POSIX rename replaces an existing empty directory, including one created by a CLI
// between lstat and publication. Use the kernel's exclusive rename for this one switch.
export function publishStage(stage: string, destination: string, platform: NodeJS.Platform) {
  if (platform === "win32") {
    try {
      NodeFS.renameSync(stage, destination); // Windows refuses to replace directories.
      return true;
    } catch (error) {
      if (exists(destination)) return false;
      throw error;
    }
  }
  const { open, load, close, DataType } = require("ffi-rs") as typeof import("ffi-rs");
  const library = "evie-import-" + NodePath.basename(stage);
  open({ library, path: "" });
  try {
    const { String: path, I32: fd, U32: flags } = DataType;
    const mac = platform === "darwin";
    const result = load({
      library,
      funcName: mac ? "renamex_np" : "renameat2",
      retType: fd,
      errno: true as const,
      // Darwin RENAME_EXCL = 4; Linux AT_FDCWD = -100 and RENAME_NOREPLACE = 1.
      paramsType: mac ? [path, path, flags] : [fd, path, fd, path, flags],
      paramsValue: mac ? [stage, destination, 4] : [-100, stage, -100, destination, 1],
    });
    if (result.value === 0) return true;
    if (exists(destination)) return false;
    throw new Error(`Cannot publish Evie import: ${result.errnoMessage} (${result.errnoCode})`);
  } finally {
    close(library);
  }
}
