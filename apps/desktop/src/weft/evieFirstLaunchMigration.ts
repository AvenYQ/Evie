// @effect-diagnostics nodeBuiltinImport:off -- First-launch migration runs in a dedicated worker before backend/observability open userdata.
import * as NodeCrypto from "node:crypto";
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

import { completionMarker, stageName, journalSwitch, ownerFile, checkDestinationPaths, finishStage, recoverMigration, lockUserdata } from "./evieMigrationTransaction.ts";
import { disableImportedProjectPull, missingSnapshotAttachments } from "./evieImportReferences.ts";

export const EVIE_MIGRATION_COMPLETED_MARKER = completionMarker;
export const EVIE_MIGRATION_SKIPPED_MARKER = ".t3-migration-skipped.json";

const dbName = "statev2.sqlite";
const preferences = ["settings.json", "client-settings.json", "desktop-settings.json", "keybindings.json", "themes"];
const otherData = ["browser-artifacts", "keybindings-migrations", "theme-backups"];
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
  NodeFS.cpSync(source, target, {
    recursive: true,
    force: false,
    errorOnExist: true,
    mode: NodeFS.constants.COPYFILE_FICLONE,
    filter: (path) => {
      const info = NodeFS.lstatSync(path);
      return info.isFile() || info.isDirectory();
    },
  });
}

// Attachments can be removed by the source server while enumerating. Continue
// copying siblings and let the snapshot determine exactly which missing files matter.
function copyAttachments(source: string, target: string) {
  const entry = stat(source);
  if (!entry) return;
  try {
    if (entry.isDirectory()) {
      NodeFS.mkdirSync(target, { recursive: true, mode: 0o700 });
      for (const name of NodeFS.readdirSync(source)) {
        copyAttachments(NodePath.join(source, name), NodePath.join(target, name));
      }
    } else if (entry.isFile()) {
      if (stat(target)) NodeFS.rmSync(target, { force: true });
      NodeFS.copyFileSync(source, target, NodeFS.constants.COPYFILE_FICLONE);
      NodeFS.chmodSync(target, 0o600);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export interface EvieMigrationInput {
  readonly homeDirectory: string;
  readonly baseDir: string;
  readonly stateDir?: string;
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
  readonly missingAttachments: ReadonlyArray<string>;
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

// Runs before Clerk, logs or the backend can create userdata, including settled launches.
export function assertSafeEviePaths(input: EvieMigrationInput) {
  if (input.isPackaged && input.baseDir && input.homeDirectory) {
    checkDestinationPaths(input.baseDir, input.homeDirectory);
    if (input.stateDir && input.stateDir !== NodePath.join(input.baseDir, "userdata")) {
      checkDestinationPaths(input.stateDir, input.homeDirectory);
    }
  }
}

export function needsFirstLaunchMigration(input: EvieMigrationInput, env: NodeJS.ProcessEnv): boolean {
  if (!isMigrationEligible(input, env)) return false;
  const { baseDir, homeDirectory } = input;
  const destination = NodePath.join(baseDir, "userdata");
  if (stat(NodePath.join(baseDir, stageName))) return true;
  const alreadySettled =
    Boolean(stat(NodePath.join(destination, EVIE_MIGRATION_COMPLETED_MARKER))) ||
    Boolean(stat(NodePath.join(destination, EVIE_MIGRATION_SKIPPED_MARKER)));

  if (alreadySettled) return false;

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
  const stage = NodePath.join(baseDir, stageName);
  const warnings: Array<string> = [];
  const now = DateTime.formatIso(DateTime.nowUnsafe());
  const stamp = formatTimestampSlug(now);

  assertSafeEviePaths(input);
  const recovered = recoverMigration(baseDir);
  if (recovered) warnings.push(recovered);
  requireDirectory(destination);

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

  const hasExistingDestination = Boolean(stat(destination));
  using originalLock = hasExistingDestination ? lockUserdata(destination) : null;
  NodeFS.mkdirSync(baseDir, { recursive: true, mode: 0o700 });
  NodeFS.mkdirSync(stage, { mode: 0o700 });
  const next = NodePath.join(stage, "userdata");
  const stageBackup = NodePath.join(stage, "backup");
  const id = NodeCrypto.randomUUID();
  const databaseBackup = uniquePath(NodePath.join(backupsRoot, `t3-import-${stamp}`));
  const preImportBackup = hasExistingDestination
    ? uniquePath(NodePath.join(backupsRoot, `pre-import-${stamp}`))
    : undefined;
  let counts: { interruptedRuns: number; cancelledRuns: number };
  let missingAttachments: string[] = [];
  let switchStarted = false;
  try {
    NodeFS.writeFileSync(NodePath.join(stage, "owned"), id, { mode: 0o600 });
    NodeFS.mkdirSync(next, { mode: 0o700 });
    NodeFS.mkdirSync(stageBackup, { mode: 0o700 });
    for (let attempt = 0; attempt < 3; attempt++) {
      const snapshot = NodePath.join(stageBackup, dbName);
      snapshotDatabase(NodePath.join(source, dbName), stage, snapshot, options?.snapshotOptions);
      const attachments = NodePath.join(next, "attachments");
      copyAttachments(NodePath.join(source, "attachments"), attachments);
      missingAttachments = missingSnapshotAttachments(snapshot, attachments);
      if (missingAttachments.length === 0) break;
    }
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
    disableImportedProjectPull(NodePath.join(next, dbName), NodePath.join(next, "settings.json"));
    NodeFS.mkdirSync(backupsRoot, { recursive: true, mode: 0o700 });
    if (hasExistingDestination && !stat(NodePath.join(destination, dbName))) {
      // A CLI or earlier startup may already have created local files. Retain unrelated files
      // verbatim and rename colliding entries aside with a warning instead of aborting.
      for (const name of NodeFS.readdirSync(destination)) {
        if (name === ownerFile || name.startsWith(`${ownerFile}-`)) continue;
        const sourceEntry = NodePath.join(destination, name);
        const collides =
          Boolean(stat(NodePath.join(next, name))) ||
          name.startsWith(dbName) ||
          name === EVIE_FIRST_RECOVERY_MARKER;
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
        importId: id,
        missingAttachments,
        importedAt: now,
        source,
        databaseBackup,
        ...(preImportBackup !== undefined ? { preImportBackup } : {}),
        ...counts,
      }),
      { mode: 0o600 },
    );

    using _publishedLock = lockUserdata(next);
    const previous = preImportBackup ? NodePath.basename(preImportBackup) : null;
    NodeFS.renameSync(stageBackup, databaseBackup);
    switchStarted = true;
    journalSwitch(stage, { id, previous, phase: "move-original" });
    if (preImportBackup) NodeFS.renameSync(destination, preImportBackup);
    journalSwitch(stage, { id, previous, phase: "publish" });
    NodeFS.renameSync(next, destination);
    finishStage(stage, id);
  } catch (error) {
    // Close the original ownership handle before recovery reacquires it at its new path.
    originalLock?.close();
    try {
      recoverMigration(baseDir);
    } catch (recoveryError) {
      if (switchStarted) throw recoveryError;
    }
    throw error;
  }

  appendMigrationLog(baseDir, [
    `INFO: Imported T3 Code history from ${source}. Backup saved to ${databaseBackup}.`,
    ...warnings.map((w) => `WARN: ${w}`),
    ...missingAttachments.map((file) => `WARN: Missing attachment: ${file}`),
  ]);

  return {
    migrated: true,
    databaseBackup,
    ...(preImportBackup !== undefined ? { preImportBackup } : {}),
    warnings,
    missingAttachments,
    ...counts,
  };
}
