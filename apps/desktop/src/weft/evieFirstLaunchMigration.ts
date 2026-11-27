// @effect-diagnostics nodeBuiltinImport:off -- No asynchronous work may precede Clerk's scheme registration.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  EVIE_FIRST_RECOVERY_MARKER,
  EVIE_HOME_DIRECTORY_NAME,
  EVIE_LEGACY_T3_HOME_DIRECTORY_NAME,
} from "@t3tools/shared/evieIdentity";
import * as DateTime from "effect/DateTime";
import { freezeImportedDatabase, snapshotDatabase } from "./evieImportDatabase.ts";

const completed = ".migrated-from-t3.json";
const dbName = "statev2.sqlite";
const preferences = ["settings.json", "client-settings.json", "desktop-settings.json", "keybindings.json", "themes"];
const otherData = ["attachments", "browser-artifacts", "keybindings-migrations", "providers", "theme-backups", "secrets"];
const stat = (path: string) => NodeFS.lstatSync(path, { throwIfNoEntry: false });

function requireDirectory(path: string) {
  const entry = stat(path);
  if (entry && !entry.isDirectory()) throw new Error(`Expected a directory at ${path}`);
}

function copyData(source: string, target: string) {
  if (!stat(source)) return;
  const secrets = NodePath.basename(source) === "secrets";
  NodeFS.cpSync(source, target, {
    recursive: true,
    force: false,
    errorOnExist: true,
    mode: NodeFS.constants.COPYFILE_FICLONE,
    filter: (path) => {
      const info = NodeFS.lstatSync(path);
      if (!info.isFile() && !info.isDirectory()) return false;
      if (!secrets || source === path) return true;
      const name = NodePath.relative(source, path).split(NodePath.sep)[0]!;
      return (
        name === "files" ||
        name === "server-signing-key.bin" ||
        name === "mcp-oauth-signing-key.bin" ||
        name === "secret-request-salt.bin" ||
        name.startsWith("provider-auth-") ||
        name.startsWith("codex-chatgpt-")
      );
    },
  });
}

export interface EvieMigrationInput {
  readonly homeDirectory: string;
  readonly baseDir: string;
  readonly isDevelopment: boolean;
  readonly isPackaged: boolean;
}

// Called with the desktop single-instance lock, before logging or the backend
// opens userdata. previous is the old Evie directory, never part of the import.
function recoverStage(stage: string, destination: string) {
  if (!stat(stage)) return;
  requireDirectory(stage);
  if (!stat(NodePath.join(stage, "owned"))) throw new Error(`Unrecognized migration directory: ${stage}`);
  const previous = NodePath.join(stage, "previous");
  if (stat(previous) && !stat(destination)) NodeFS.renameSync(previous, destination);
  NodeFS.rmSync(stage, { recursive: true, force: true });
}

export function migrateFirstLaunch(input: EvieMigrationInput, env: NodeJS.ProcessEnv): boolean {
  const { baseDir, homeDirectory } = input;
  if (
    !input.isPackaged ||
    input.isDevelopment ||
    !homeDirectory ||
    !baseDir ||
    env.EVIE_HOME !== undefined ||
    env.T3CODE_HOME !== undefined ||
    baseDir !== NodePath.join(homeDirectory, EVIE_HOME_DIRECTORY_NAME)
  ) {
    return false;
  }
  const destination = NodePath.join(baseDir, "userdata");
  const stage = NodePath.join(baseDir, ".t3-import-staging");
  requireDirectory(baseDir);
  requireDirectory(destination);
  recoverStage(stage, destination);
  if (stat(NodePath.join(destination, completed)) || stat(NodePath.join(destination, dbName))) return false;
  const upstream = NodePath.join(homeDirectory, EVIE_LEGACY_T3_HOME_DIRECTORY_NAME);
  const source = NodePath.join(upstream, "userdata");
  requireDirectory(upstream);
  requireDirectory(source);
  if (!stat(NodePath.join(source, dbName))) return false;

  NodeFS.mkdirSync(baseDir, { recursive: true, mode: 0o700 });
  NodeFS.mkdirSync(stage, { mode: 0o700 });
  const next = NodePath.join(stage, "userdata");
  const previous = NodePath.join(stage, "previous");
  try {
    NodeFS.writeFileSync(NodePath.join(stage, "owned"), "1");
    NodeFS.mkdirSync(next, { mode: 0o700 });
    const now = DateTime.formatIso(DateTime.nowUnsafe());
    // Keep the raw snapshot, settings and inactive workflow definitions under
    // the same rename boundary as the imported DB, outside workflow discovery.
    const backupName = NodePath.join("backups", `t3-import-${now.replaceAll(":", "-")}`);
    const backup = NodePath.join(next, backupName);
    NodeFS.mkdirSync(backup, { recursive: true, mode: 0o700 });
    snapshotDatabase(NodePath.join(source, dbName), stage, NodePath.join(backup, dbName));
    NodeFS.chmodSync(NodePath.join(backup, dbName), 0o600);
    NodeFS.copyFileSync(NodePath.join(backup, dbName), NodePath.join(next, dbName), NodeFS.constants.COPYFILE_FICLONE);
    NodeFS.chmodSync(NodePath.join(next, dbName), 0o600);
    const counts = freezeImportedDatabase(NodePath.join(next, dbName), now);
    for (const name of preferences) {
      copyData(NodePath.join(source, name), NodePath.join(backup, name));
      copyData(NodePath.join(backup, name), NodePath.join(next, name));
    }
    copyData(NodePath.join(upstream, "workflows"), NodePath.join(backup, "workflows"));
    for (const name of otherData) copyData(NodePath.join(source, name), NodePath.join(next, name));
    if (stat(NodePath.join(next, "secrets"))) NodeFS.chmodSync(NodePath.join(next, "secrets"), 0o700);
    NodeFS.writeFileSync(NodePath.join(next, EVIE_FIRST_RECOVERY_MARKER), "", { mode: 0o600 });
    NodeFS.writeFileSync(
      NodePath.join(next, completed),
      JSON.stringify({ importedAt: now, source, backup: backupName, ...counts }),
      { mode: 0o600 },
    );

    // A CLI or an earlier app may already have made local files. Reject any
    // collision, including dangling links; retain unrelated files verbatim.
    if (stat(destination)) {
      for (const name of NodeFS.readdirSync(destination)) {
        if (stat(NodePath.join(next, name)) || name.startsWith(dbName) || name.startsWith("server-owner.sqlite")) {
          throw new Error(`Existing Evie data conflicts with the import: ${NodePath.join(destination, name)}`);
        }
        NodeFS.cpSync(NodePath.join(destination, name), NodePath.join(next, name), {
          recursive: true,
          verbatimSymlinks: true,
        });
      }
      NodeFS.renameSync(destination, previous);
    }
    NodeFS.renameSync(next, destination);
  } finally {
    if (stat(previous) && !stat(destination)) NodeFS.renameSync(previous, destination);
    NodeFS.rmSync(stage, { recursive: true, force: true });
  }
  return true;
}
