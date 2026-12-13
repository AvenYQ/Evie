// oxlint-disable effecttsgo/node-builtin-import -- Pre-ready path checks and the import worker use synchronous filesystem operations.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeChildProcess from "node:child_process";
import {
  EVIE_FIRST_RECOVERY_MARKER,
  EVIE_HOME_DIRECTORY_NAME,
  EVIE_LEGACY_T3_HOME_DIRECTORY_NAME,
} from "@t3tools/shared/evieIdentity";
import * as DateTime from "effect/DateTime";
import { freezeImportedDatabase, snapshotDatabase } from "./evieImportDatabase.ts";
import {
  assertSafeEviePaths,
  exists,
  publishStage,
  stageNames,
  stageOwner,
  stagePrefix,
} from "./evieImportPaths.ts";
import { disableImportedProjectPull, copySettings } from "./evieImportSettings.ts";

const dbName = "statev2.sqlite";
const notice = ".evie-t3-import-noticed";
export interface EvieMigrationInput {
  readonly homeDirectory: string;
  readonly baseDir: string;
  readonly stateDir?: string;
  readonly appDataDirectory: string;
  readonly platform: NodeJS.Platform;
  readonly isDevelopment: boolean;
  readonly isPackaged: boolean;
}

export interface EvieMigrationResult {
  readonly databaseBackup: string;
  readonly interruptedRuns: number;
  readonly cancelledRuns: number;
}

function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

function removeOwnedStage(home: string, name: string, currentOwner?: string) {
  const path = NodePath.join(home, name);
  const marker = NodePath.join(path, stageOwner);
  if (
    !/^\.evie-import-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(name) ||
    !NodeFS.lstatSync(path, { throwIfNoEntry: false })?.isDirectory() ||
    NodeFS.realpathSync.native(path) !== NodePath.join(NodeFS.realpathSync.native(home), name) ||
    !NodeFS.lstatSync(marker, { throwIfNoEntry: false })?.isFile()
  )
    return;
  const owner = NodeFS.readFileSync(marker, "utf8");
  const [id, pidText] = owner.split("/");
  const pid = Number(pidText);
  if (
    name !== stagePrefix + id ||
    !Number.isSafeInteger(pid) ||
    pid <= 0 ||
    owner !== `${id}/${pid}`
  )
    return;
  // Two desktop profiles can share a home. A live import is not crash debris.
  if (owner !== currentOwner && processAlive(pid)) return;
  NodeFS.rmSync(path, { recursive: true });
}

const sourceRoot = (home: string) => NodePath.join(home, EVIE_LEGACY_T3_HOME_DIRECTORY_NAME);
export function firstLaunchAction(input: EvieMigrationInput, env: NodeJS.ProcessEnv) {
  if (
    !input.isPackaged ||
    input.isDevelopment ||
    env.EVIE_HOME !== undefined ||
    env.T3CODE_HOME !== undefined ||
    input.baseDir !== NodePath.join(input.homeDirectory, EVIE_HOME_DIRECTORY_NAME)
  )
    return;
  if (exists(input.baseDir)) {
    if (!exists(NodePath.join(input.homeDirectory, notice))) return "notice";
    return;
  }
  if (
    exists(NodePath.join(sourceRoot(input.homeDirectory), "userdata", dbName)) ||
    stageNames(input.homeDirectory).length
  )
    return "import";
}

export function markImportNotice(home: string) {
  const path = NodePath.join(home, notice);
  if (!exists(path)) NodeFS.writeFileSync(path, "", { flag: "wx", mode: 0o600 });
}

function officialServerActive(source: string, platform: NodeJS.Platform) {
  const runtime = NodePath.join(source, "server-runtime.json");
  if (exists(runtime)) {
    const { pid } = JSON.parse(NodeFS.readFileSync(runtime, "utf8"));
    if (Number.isSafeInteger(pid) && pid > 0 && processAlive(pid)) return true;
  }
  const lock = NodePath.join(source, "server-owner.sqlite");
  const stat = NodeFS.lstatSync(lock, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isFile()) throw new Error(`Invalid T3 ownership lock: ${lock}`);
  // serverOwnership holds BEGIN EXCLUSIVE on an empty rollback-mode file. A schema
  // read detects that lock. Never attach SQLite to an unexpected database or its WAL.
  if (stat.size === 0 && !["-wal", "-shm", "-journal"].some((s) => exists(lock + s))) {
    try {
      using reader = new NodeSqlite.DatabaseSync(lock, { readOnly: true, timeout: 0 });
      reader.prepare("SELECT 1 FROM sqlite_schema").get();
      return false;
    } catch (error) {
      if ((error as { errcode?: number }).errcode === 5) return true;
      throw error;
    }
  }
  // Query open handles instead. Even a read-only SQLite reader can change -shm.
  const win = platform === "win32";
  const probe = win
    ? NodeChildProcess.spawnSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "try { [IO.File]::Open($env:EVIE_LOCK_PROBE, 'Open', 'Read', 'None').Dispose(); exit 1 } catch [IO.IOException] { exit 0 }",
        ],
        { env: { ...process.env, EVIE_LOCK_PROBE: lock }, encoding: "utf8", timeout: 20000 },
      )
    : // -n/-P skip DNS and port-name lookups, which made lsof slow enough to time out under load.
      NodeChildProcess.spawnSync("lsof", ["-n", "-P", "-w", "-t", "--", lock], {
        encoding: "utf8",
        timeout: 20000,
      });
  if (probe.status === 0) return true;
  if (probe.status === 1 && !probe.stderr.trim()) return false;
  throw new Error(`Could not verify T3 Code ownership of ${lock}: ${probe.error ?? probe.stderr}`);
}

function copyData(source: string, target: string) {
  if (exists(source))
    NodeFS.cpSync(source, target, {
      recursive: true,
      errorOnExist: true,
      force: false,
      mode: NodeFS.constants.COPYFILE_FICLONE,
      filter: (path) => {
        const stat = NodeFS.lstatSync(path);
        return stat.isFile() || stat.isDirectory();
      },
    });
}

export function migrateFirstLaunch(
  input: EvieMigrationInput,
  env: NodeJS.ProcessEnv,
): EvieMigrationResult | null {
  assertSafeEviePaths(input);
  if (firstLaunchAction(input, env) !== "import") return null;
  const { baseDir, homeDirectory } = input;
  for (const name of stageNames(homeDirectory)) removeOwnedStage(homeDirectory, name);
  const upstream = sourceRoot(homeDirectory);
  const source = NodePath.join(upstream, "userdata");
  const db = NodePath.join(source, dbName);
  if (!exists(db)) return null;
  if (!NodeFS.lstatSync(source).isDirectory())
    throw new Error(`Invalid source userdata: ${source}`);
  if (officialServerActive(source, input.platform))
    throw Object.assign(new Error("T3 Code is running"), { code: "T3_RUNNING" });

  const id = NodeCrypto.randomUUID();
  const owner = `${id}/${process.pid}`;
  const name = stagePrefix + id;
  const stage = NodePath.join(homeDirectory, name);
  const next = NodePath.join(stage, "userdata");
  const backup = NodePath.join("backups", "t3-import-" + id);
  const archive = NodePath.join(stage, backup);
  NodeFS.mkdirSync(stage, { mode: 0o700 });
  try {
    NodeFS.writeFileSync(NodePath.join(stage, stageOwner), owner, { flag: "wx", mode: 0o600 });
    NodeFS.mkdirSync(next, { mode: 0o700 });
    NodeFS.mkdirSync(archive, { recursive: true, mode: 0o700 });
    snapshotDatabase(db, stage, NodePath.join(archive, dbName));
    NodeFS.chmodSync(NodePath.join(archive, dbName), 0o600);
    const copy = NodePath.join(next, dbName);
    NodeFS.copyFileSync(NodePath.join(archive, dbName), copy, NodeFS.constants.COPYFILE_FICLONE);
    const counts = freezeImportedDatabase(copy, DateTime.formatIso(DateTime.nowUnsafe()));
    const settings = NodePath.join(archive, "settings.json");
    copySettings(NodePath.join(source, "settings.json"), settings, homeDirectory);
    copyData(settings, NodePath.join(next, "settings.json"));
    disableImportedProjectPull(copy, NodePath.join(next, "settings.json"));
    for (const name of [
      "client-settings.json",
      "desktop-settings.json",
      "keybindings.json",
      "themes",
    ]) {
      copyData(NodePath.join(source, name), NodePath.join(archive, name));
      copyData(NodePath.join(archive, name), NodePath.join(next, name));
    }
    copyData(NodePath.join(upstream, "workflows"), NodePath.join(archive, "workflows"));
    for (const name of [
      "attachments",
      "browser-artifacts",
      "keybindings-migrations",
      "theme-backups",
    ]) {
      copyData(NodePath.join(source, name), NodePath.join(next, name));
    }
    NodeFS.writeFileSync(NodePath.join(next, EVIE_FIRST_RECOVERY_MARKER), "", { mode: 0o600 });
    if (!publishStage(stage, baseDir, input.platform)) {
      assertSafeEviePaths(input);
      return null;
    }
    NodeFS.unlinkSync(NodePath.join(baseDir, stageOwner));
    return { databaseBackup: NodePath.join(baseDir, backup), ...counts };
  } finally {
    removeOwnedStage(homeDirectory, name, owner);
  }
}
