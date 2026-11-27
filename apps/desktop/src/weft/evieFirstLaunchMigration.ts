// @effect-diagnostics nodeBuiltinImport:off -- First-launch migration runs in a dedicated worker before backend/observability open userdata.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  EVIE_FIRST_RECOVERY_MARKER,
  EVIE_HOME_DIRECTORY_NAME,
  EVIE_LEGACY_T3_HOME_DIRECTORY_NAME,
} from "@t3tools/shared/evieIdentity";
import * as DateTime from "effect/DateTime";
import {
  freezeImportedDatabase,
  snapshotDatabase,
  type SnapshotDatabaseOptions,
} from "./evieImportDatabase.ts";

export const EVIE_MIGRATION_COMPLETED_MARKER = ".migrated-from-t3.json";
export const EVIE_MIGRATION_SKIPPED_MARKER = ".t3-migration-skipped.json";

const dbName = "statev2.sqlite";
const preferences = ["settings.json", "client-settings.json", "desktop-settings.json", "keybindings.json", "themes"];
const otherData = ["attachments", "browser-artifacts", "keybindings-migrations", "providers", "theme-backups", "secrets"];
const stat = (path: string) => {
  try {
    return NodeFS.lstatSync(path, { throwIfNoEntry: false });
  } catch (error) {
    if (error instanceof Error && (error as { code?: unknown }).code === "ENOTDIR") {
      return undefined;
    }
    throw error;
  }
};

function requireDirectory(path: string) {
  const entry = stat(path);
  if (entry && !entry.isDirectory()) throw new Error(`Expected a directory at ${path}`);
}

function formatTimestampSlug(iso: string): string {
  return iso.replaceAll(":", "-").replaceAll(".", "-");
}

function uniquePath(basePath: string): string {
  if (!stat(basePath)) return basePath;
  for (let i = 1; i < 1000; i++) {
    const candidate = `${basePath}-${i}`;
    if (!stat(candidate)) return candidate;
  }
  return `${basePath}-${DateTime.toEpochMillis(DateTime.nowUnsafe())}`;
}

function uniqueEntryName(directory: string, baseName: string): string {
  if (!stat(NodePath.join(directory, baseName))) return baseName;
  for (let i = 1; i < 1000; i++) {
    const candidate = `${baseName}-${i}`;
    if (!stat(NodePath.join(directory, candidate))) return candidate;
  }
  return `${baseName}-${DateTime.toEpochMillis(DateTime.nowUnsafe())}`;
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

export interface EvieMigrationOptions {
  readonly snapshotOptions?: SnapshotDatabaseOptions;
}

export interface EvieMigrationResult {
  readonly migrated: true;
  readonly databaseBackup: string;
  readonly preImportBackup?: string;
  readonly warnings: ReadonlyArray<string>;
  readonly interruptedRuns: number;
  readonly cancelledRuns: number;
}

export function migrationLogDir(baseDir: string): string {
  return NodePath.join(baseDir, "userdata", "logs");
}

export function migrationLogPath(baseDir: string): string {
  return NodePath.join(migrationLogDir(baseDir), "evie-migration.log");
}

export function appendMigrationLog(baseDir: string, entries: ReadonlyArray<string>): void {
  if (entries.length === 0) return;
  try {
    const logDir = migrationLogDir(baseDir);
    NodeFS.mkdirSync(logDir, { recursive: true, mode: 0o700 });
    const now = DateTime.formatIso(DateTime.nowUnsafe());
    const text = entries.map((entry) => `[${now}] ${entry}\n`).join("");
    NodeFS.appendFileSync(migrationLogPath(baseDir), text, { encoding: "utf8", mode: 0o600 });
  } catch {
    // Logging must never mask the primary error or block startup (e.g. ENOSPC).
  }
}

export function writeMigrationSkippedMarker(baseDir: string, lastError?: string): string {
  const destination = NodePath.join(baseDir, "userdata");
  const markerPath = NodePath.join(destination, EVIE_MIGRATION_SKIPPED_MARKER);
  const now = DateTime.formatIso(DateTime.nowUnsafe());
  NodeFS.mkdirSync(destination, { recursive: true, mode: 0o700 });
  NodeFS.writeFileSync(
    markerPath,
    JSON.stringify(
      {
        skippedAt: now,
        reason: "user-skipped-after-error",
        ...(lastError ? { lastError } : {}),
        reimportInstructions:
          `Quit Evie, delete "${markerPath}" (and "${NodePath.join(destination, EVIE_MIGRATION_COMPLETED_MARKER)}" if present), then relaunch Evie.`,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  appendMigrationLog(baseDir, [
    `INFO: User skipped T3 Code first-launch import.${lastError ? ` Last error: ${lastError}` : ""}`,
    `INFO: To re-run T3 Code import manually, quit Evie, delete "${markerPath}", and relaunch Evie.`,
    `INFO: 如需之后手动重新导入 T3 Code 历史，请先退出 Evie，删除 "${markerPath}" 后重新启动 Evie。`,
  ]);
  return markerPath;
}

function isMigrationEligible(input: EvieMigrationInput, env: NodeJS.ProcessEnv): boolean {
  const { baseDir, homeDirectory } = input;
  return !(
    !input.isPackaged ||
    input.isDevelopment ||
    !homeDirectory ||
    !baseDir ||
    env.EVIE_HOME !== undefined ||
    env.T3CODE_HOME !== undefined ||
    baseDir !== NodePath.join(homeDirectory, EVIE_HOME_DIRECTORY_NAME)
  );
}

// Called with the desktop single-instance lock, before logging or the backend
// opens userdata. Any recovery anomaly degrades to a warning and never blocks startup.
function recoverStage(
  defaultStage: string,
  destination: string,
  backupsRoot: string,
  stamp: string,
  warnings: Array<string>,
): string {
  const entry = stat(defaultStage);
  if (!entry) return defaultStage;
  try {
    if (!entry.isDirectory() || !stat(NodePath.join(defaultStage, "owned"))) {
      warnings.push(`Unrecognized migration staging path found at ${defaultStage}; moving aside instead of deleting.`);
      NodeFS.mkdirSync(backupsRoot, { recursive: true, mode: 0o700 });
      const aside = uniquePath(NodePath.join(backupsRoot, `unrecognized-staging-${stamp}`));
      NodeFS.renameSync(defaultStage, aside);
      return defaultStage;
    }
    const previous = NodePath.join(defaultStage, "previous");
    if (stat(previous) && !stat(destination)) {
      NodeFS.renameSync(previous, destination);
    }
    NodeFS.rmSync(defaultStage, { recursive: true, force: true });
    return defaultStage;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    warnings.push(`Could not clean up previous migration staging at ${defaultStage}: ${reason}`);
    return uniquePath(NodePath.join(NodePath.dirname(defaultStage), `.t3-import-staging-${stamp}`));
  }
}

/** Fast synchronous check used before awaiting app.whenReady() to avoid unnecessary startup delay. */
export function needsFirstLaunchMigration(input: EvieMigrationInput, env: NodeJS.ProcessEnv): boolean {
  if (!isMigrationEligible(input, env)) return false;
  const { baseDir, homeDirectory } = input;
  const destination = NodePath.join(baseDir, "userdata");
  const defaultStage = NodePath.join(baseDir, ".t3-import-staging");
  const backupsRoot = NodePath.join(baseDir, "backups");

  const alreadySettled =
    Boolean(stat(NodePath.join(destination, EVIE_MIGRATION_COMPLETED_MARKER))) ||
    Boolean(stat(NodePath.join(destination, EVIE_MIGRATION_SKIPPED_MARKER)));

  if (alreadySettled) {
    if (stat(defaultStage)) {
      const warnings: Array<string> = [];
      const stamp = formatTimestampSlug(DateTime.formatIso(DateTime.nowUnsafe()));
      recoverStage(defaultStage, destination, backupsRoot, stamp, warnings);
      appendMigrationLog(baseDir, warnings.map((w) => `WARN: ${w}`));
    }
    return false;
  }

  const upstream = NodePath.join(homeDirectory, EVIE_LEGACY_T3_HOME_DIRECTORY_NAME);
  const source = NodePath.join(upstream, "userdata");
  const sourceDb = stat(NodePath.join(source, dbName));
  return Boolean(sourceDb);
}

export function migrateFirstLaunch(
  input: EvieMigrationInput,
  env: NodeJS.ProcessEnv,
  options?: EvieMigrationOptions,
): EvieMigrationResult | null {
  if (!isMigrationEligible(input, env)) return null;
  const { baseDir, homeDirectory } = input;
  const destination = NodePath.join(baseDir, "userdata");
  const backupsRoot = NodePath.join(baseDir, "backups");
  const defaultStage = NodePath.join(baseDir, ".t3-import-staging");
  const warnings: Array<string> = [];
  const now = DateTime.formatIso(DateTime.nowUnsafe());
  const stamp = formatTimestampSlug(now);

  requireDirectory(baseDir);
  requireDirectory(destination);
  const stage = recoverStage(defaultStage, destination, backupsRoot, stamp, warnings);

  // Trigger only on completion or skipped marker (never on statev2.sqlite existence),
  // so a pre-existing T1 empty DB or a crash between renames still migrates cleanly.
  if (
    stat(NodePath.join(destination, EVIE_MIGRATION_COMPLETED_MARKER)) ||
    stat(NodePath.join(destination, EVIE_MIGRATION_SKIPPED_MARKER))
  ) {
    appendMigrationLog(baseDir, warnings.map((w) => `WARN: ${w}`));
    return null;
  }

  const upstream = NodePath.join(homeDirectory, EVIE_LEGACY_T3_HOME_DIRECTORY_NAME);
  const source = NodePath.join(upstream, "userdata");
  requireDirectory(upstream);
  requireDirectory(source);
  if (!stat(NodePath.join(source, dbName))) {
    appendMigrationLog(baseDir, warnings.map((w) => `WARN: ${w}`));
    return null;
  }

  NodeFS.mkdirSync(baseDir, { recursive: true, mode: 0o700 });
  NodeFS.mkdirSync(stage, { mode: 0o700 });
  const next = NodePath.join(stage, "userdata");
  const previous = NodePath.join(stage, "previous");
  const stageBackup = NodePath.join(stage, "backup");
  let databaseBackupCommitted: string | undefined;
  let preImportBackupCommitted: string | undefined;
  let destinationCommitted = false;
  let databaseBackup: string;
  let preImportBackup: string | undefined;
  let counts: { interruptedRuns: number; cancelledRuns: number };

  try {
    NodeFS.writeFileSync(NodePath.join(stage, "owned"), "1");
    NodeFS.mkdirSync(next, { mode: 0o700 });
    NodeFS.mkdirSync(stageBackup, { recursive: true, mode: 0o700 });

    snapshotDatabase(
      NodePath.join(source, dbName),
      stage,
      NodePath.join(stageBackup, dbName),
      options?.snapshotOptions,
    );
    NodeFS.chmodSync(NodePath.join(stageBackup, dbName), 0o600);
    NodeFS.copyFileSync(
      NodePath.join(stageBackup, dbName),
      NodePath.join(next, dbName),
      NodeFS.constants.COPYFILE_FICLONE,
    );
    NodeFS.chmodSync(NodePath.join(next, dbName), 0o600);
    counts = freezeImportedDatabase(NodePath.join(next, dbName), now);
    for (const name of preferences) {
      copyData(NodePath.join(source, name), NodePath.join(stageBackup, name));
      copyData(NodePath.join(stageBackup, name), NodePath.join(next, name));
    }
    // Keep inactive workflow definitions in ~/.evie/backups, outside active workflow discovery.
    copyData(NodePath.join(upstream, "workflows"), NodePath.join(stageBackup, "workflows"));
    for (const name of otherData) copyData(NodePath.join(source, name), NodePath.join(next, name));
    if (stat(NodePath.join(next, "secrets"))) NodeFS.chmodSync(NodePath.join(next, "secrets"), 0o700);

    NodeFS.mkdirSync(backupsRoot, { recursive: true, mode: 0o700 });
    databaseBackup = uniquePath(NodePath.join(backupsRoot, `t3-import-${stamp}`));

    const hasExistingDestination = Boolean(stat(destination));
    const hasExistingDb = hasExistingDestination && Boolean(stat(NodePath.join(destination, dbName)));

    if (hasExistingDb) {
      // Existing DB without a completion marker (e.g. from a T1 build): preserve the whole
      // existing userdata under ~/.evie/backups/pre-import-<timestamp>/ without deleting it.
      preImportBackup = uniquePath(NodePath.join(backupsRoot, `pre-import-${stamp}`));
      warnings.push(
        `Existing Evie userdata with ${dbName} (no migration marker) moved to ${preImportBackup}.`,
      );
    } else if (hasExistingDestination) {
      // A CLI or earlier startup may already have created local files. Retain unrelated files
      // verbatim and rename colliding entries aside with a warning instead of aborting.
      for (const name of NodeFS.readdirSync(destination)) {
        const sourceEntry = NodePath.join(destination, name);
        const collides =
          Boolean(stat(NodePath.join(next, name))) ||
          name.startsWith(dbName) ||
          name.startsWith("server-owner.sqlite");
        if (collides) {
          const preservedName = uniqueEntryName(next, `${name}.pre-import-${stamp}`);
          NodeFS.cpSync(sourceEntry, NodePath.join(next, preservedName), {
            recursive: true,
            verbatimSymlinks: true,
          });
          warnings.push(
            `Existing Evie item "${name}" conflicted with the import and was preserved as "${preservedName}".`,
          );
        } else {
          NodeFS.cpSync(sourceEntry, NodePath.join(next, name), {
            recursive: true,
            verbatimSymlinks: true,
          });
        }
      }
    }

    NodeFS.writeFileSync(NodePath.join(next, EVIE_FIRST_RECOVERY_MARKER), "", { mode: 0o600 });
    NodeFS.writeFileSync(
      NodePath.join(next, EVIE_MIGRATION_COMPLETED_MARKER),
      JSON.stringify({
        importedAt: now,
        source,
        databaseBackup,
        ...(preImportBackup !== undefined ? { preImportBackup } : {}),
        ...counts,
      }),
      { mode: 0o600 },
    );

    NodeFS.renameSync(stageBackup, databaseBackup);
    databaseBackupCommitted = databaseBackup;
    if (hasExistingDb && preImportBackup !== undefined) {
      NodeFS.renameSync(destination, preImportBackup);
      preImportBackupCommitted = preImportBackup;
    } else if (hasExistingDestination) {
      NodeFS.renameSync(destination, previous);
    }
    NodeFS.renameSync(next, destination);
    destinationCommitted = true;
  } finally {
    if (!destinationCommitted) {
      if (preImportBackupCommitted && stat(preImportBackupCommitted) && !stat(destination)) {
        NodeFS.renameSync(preImportBackupCommitted, destination);
      } else if (stat(previous) && !stat(destination)) {
        NodeFS.renameSync(previous, destination);
      }
      if (databaseBackupCommitted && stat(databaseBackupCommitted)) {
        NodeFS.rmSync(databaseBackupCommitted, { recursive: true, force: true });
      }
    }
    NodeFS.rmSync(stage, { recursive: true, force: true });
  }

  appendMigrationLog(baseDir, [
    `INFO: Imported T3 Code history from ${source}. Backup saved to ${databaseBackup}.`,
    ...warnings.map((w) => `WARN: ${w}`),
  ]);

  return {
    migrated: true,
    databaseBackup,
    ...(preImportBackup !== undefined ? { preImportBackup } : {}),
    warnings,
    ...counts,
  };
}
