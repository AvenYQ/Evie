// @effect-diagnostics nodeBuiltinImport:off -- Pre-ready filesystem checks and SQLite ownership run before desktop services exist.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { EVIE_LEGACY_T3_HOME_DIRECTORY_NAME } from "@t3tools/shared/evieIdentity";

export const completionMarker = ".migrated-from-t3.json";
export const stageName = ".t3-import-staging";
export const ownerFile = "server-owner.sqlite";
const journalName = "switch.json";
const exists = (path: string) => NodeFS.lstatSync(path, { throwIfNoEntry: false }) !== undefined;

function startupBlocked(message: string) {
  return Object.assign(new Error(message), { code: "EVIE_STARTUP_BLOCKED" });
}

// Resolve dangling links too: mkdir through a dangling link must never create an official path.
function canonical(path: string, seen = new Set<string>()): string {
  try {
    return NodeFS.realpathSync.native(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ELOOP") {
      throw startupBlocked(
        `Evie 数据路径存在循环软链接，请先修复后再启动。\nSymlink cycle at ${path}`,
      );
    }
    if (code !== "ENOENT") throw error;
    if (seen.has(path)) {
      throw startupBlocked(
        `Evie 数据路径存在循环软链接，请先修复后再启动。\nSymlink cycle at ${path}`,
      );
    }
    seen.add(path);
    if (NodeFS.lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
      return canonical(NodePath.resolve(NodePath.dirname(path), NodeFS.readlinkSync(path)), seen);
    }
    const parent = NodePath.dirname(path);
    if (parent === path) return path;
    return NodePath.join(canonical(parent, seen), NodePath.basename(path));
  }
}

function within(root: string, path: string) {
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

export function checkDestinationPaths(baseDir: string, homeDirectory: string) {
  const official = canonical(NodePath.join(homeDirectory, EVIE_LEGACY_T3_HOME_DIRECTORY_NAME));
  const seen = new Set<string>();
  function visit(path: string, depth: number) {
    const resolved = canonical(path);
    if (within(official, resolved) || within(resolved, official)) {
      throw startupBlocked(
        `Evie 数据路径指向 T3 Code 数据目录。请先调整链接，再启动 Evie。\nEvie data path overlaps T3 Code data: ${path} → ${resolved}`,
      );
    }
    if (seen.has(resolved)) return;
    seen.add(resolved);
    if (!NodeFS.statSync(resolved, { throwIfNoEntry: false })?.isDirectory()) return;
    for (const entry of NodeFS.readdirSync(resolved, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const child = NodePath.join(resolved, entry.name);
      if (depth === 0 && nonRecursiveRootEntries.has(entry.name)) {
        const childResolved = canonical(child);
        if (within(official, childResolved) || within(childResolved, official)) {
          throw startupBlocked(
            `Evie 数据路径指向 T3 Code 数据目录。请先调整链接，再启动 Evie。\nEvie data path overlaps T3 Code data: ${child} → ${childResolved}`,
          );
        }
        continue;
      }
      visit(child, depth + 1);
    }
  }
  visit(baseDir, 0);
}

// Same exclusive transaction as serverOwnership.openOwnershipLock. Hold both old and
// new lock files across publication. A CLI creating userdata in the gap makes rename
// fail (nonempty directory); recovery then preserves both directories for the user.
export function lockUserdata(directory: string) {
  let db: NodeSqlite.DatabaseSync | undefined;
  try {
    db = new NodeSqlite.DatabaseSync(NodePath.join(directory, ownerFile));
    db.exec("PRAGMA busy_timeout=250; BEGIN EXCLUSIVE");
    return db;
  } catch (error) {
    db?.close();
    throw startupBlocked(
      `无法独占 Evie 数据目录，请关闭使用它的 Evie 命令行服务并检查目录权限，再重新启动。\nClose the Evie server using ${directory} and retry.\n${String(error)}`,
    );
  }
}

interface Journal {
  readonly id: string;
  readonly phase: "move-original" | "publish";
  readonly previous: string | null;
}

export function journalSwitch(stage: string, journal: Journal) {
  const temp = NodePath.join(stage, "switch.tmp");
  NodeFS.writeFileSync(temp, JSON.stringify(journal), { mode: 0o600, flush: true });
  NodeFS.renameSync(temp, NodePath.join(stage, journalName));
}

function readMarker(path: string) {
  if (!exists(path)) return undefined;
  return JSON.parse(NodeFS.readFileSync(path, "utf8"));
}

function backupPath(baseDir: string, name: unknown): string {
  if (typeof name !== "string" || !/^pre-import-[\w.-]+$/.test(name)) {
    throw new Error("Invalid pre-import backup name in migration journal");
  }
  return NodePath.join(baseDir, "backups", name);
}

// Remove only our metadata and the now-empty directory. Unexpected contents always survive.
export function finishStage(stage: string, id: string) {
  if (NodeFS.readFileSync(NodePath.join(stage, "owned"), "utf8") !== id) {
    throw new Error(`Migration staging ownership changed at ${stage}`);
  }
  NodeFS.unlinkSync(NodePath.join(stage, journalName));
  NodeFS.unlinkSync(NodePath.join(stage, "owned"));
  NodeFS.rmdirSync(stage);
}

export function recoverMigration(baseDir: string): string | undefined {
  const stage = NodePath.join(baseDir, stageName);
  if (!exists(stage)) return;
  const destination = NodePath.join(baseDir, "userdata");
  const backups = NodePath.join(baseDir, "backups");
  try {
    const isDirectory = NodeFS.lstatSync(stage).isDirectory();
    const owner = NodePath.join(stage, "owned");
    const owned = isDirectory && NodeFS.lstatSync(owner, { throwIfNoEntry: false })?.isFile();
    let previous: string | undefined;
    if (owned) {
      const id = NodeFS.readFileSync(owner, "utf8");
      const journal = readMarker(NodePath.join(stage, journalName)) as Journal | undefined;
      if (journal !== undefined) {
        if (
          !journal.id ||
          journal.id !== id ||
          !["move-original", "publish"].includes(journal.phase)
        ) {
          throw new Error("Invalid migration journal");
        }
        if (journal.previous !== null) previous = backupPath(baseDir, journal.previous);
        if (
          journal.phase === "publish" &&
          readMarker(NodePath.join(destination, completionMarker))?.importId === id
        ) {
          finishStage(stage, id);
          return;
        }
        if (journal.phase === "publish" && previous && !exists(previous)) {
          throw new Error(`Missing original Evie backup: ${previous}`);
        }
      } else if (id === "1") {
        // Upgrade recovery for releases that predate the journal.
        previous = NodePath.join(stage, "previous");
        if (!exists(previous)) {
          const oldBackup = readMarker(
            NodePath.join(stage, "userdata", completionMarker),
          )?.preImportBackup;
          if (
            typeof oldBackup === "string" &&
            backupPath(baseDir, NodePath.basename(oldBackup)) === oldBackup
          ) {
            previous = oldBackup;
          }
        }
      }
      if (previous && exists(previous)) {
        if (exists(destination))
          throw new Error(
            `Both directories contain Evie data. 请先核对并保留两个目录：\n${destination}\n${previous}`,
          );
        using _lock = lockUserdata(previous);
        NodeFS.renameSync(previous, destination);
      }
    }
    NodeFS.mkdirSync(backups, { recursive: true, mode: 0o700 });
    const aside = NodeFS.mkdtempSync(
      NodePath.join(backups, owned ? "interrupted-import-" : "unrecognized-staging-"),
    );
    NodeFS.renameSync(stage, NodePath.join(aside, "staging"));
    return `${owned ? "Interrupted import" : "Unrecognized migration staging"} preserved at ${aside}.`;
  } catch (error) {
    throw startupBlocked(
      `无法恢复上次导入。请保留现有目录并检查以下路径后重启。\nCannot recover import at ${stage}.\n${String(error)}`,
    );
  }
}
