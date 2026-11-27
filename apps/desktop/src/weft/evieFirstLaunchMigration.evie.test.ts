// @effect-diagnostics nodeBuiltinImport:off -- First-launch migration tests operate on temporary filesystem fixtures.
import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeWorkerThreads from "node:worker_threads";
import { assert, describe, it } from "@effect/vitest";
import { EVIE_FIRST_RECOVERY_MARKER } from "@t3tools/shared/evieIdentity";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { afterEach } from "vite-plus/test";

import {
  EVIE_MIGRATION_COMPLETED_MARKER,
  EVIE_MIGRATION_SKIPPED_MARKER,
  assertSafeEviePaths,
  migrateFirstLaunch,
  migrationLogDir,
  migrationLogPath,
  needsFirstLaunchMigration,
  type EvieMigrationInput,
} from "./evieFirstLaunchMigration.ts";
import { snapshotDatabase } from "./evieImportDatabase.ts";
import {
  formatMigrationError,
  guardMigrationQuit,
  importBeforeDesktopStartup,
  protectEvieStartup,
  recoverBeforeClerk,
  type EvieMigrationDialogHost,
} from "./evieMigrationDialog.ts";
import { journalSwitch, recoverMigration, stageName } from "./evieMigrationTransaction.ts";

const tempDirs: Array<string> = [];

function makeTempHome(): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "evie-first-launch-"));
  tempDirs.push(dir);
  return dir;
}

function captureThrow(fn: () => void): unknown {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error;
  }
}

function defaultInput(homeDirectory: string): EvieMigrationInput {
  return {
    homeDirectory,
    baseDir: NodePath.join(homeDirectory, ".evie"),
    isDevelopment: false,
    isPackaged: true,
  };
}

function hashTree(root: string): Record<string, string> {
  const result: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true }).toSorted((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const fullPath = NodePath.join(dir, entry.name);
      const rel = NodePath.relative(root, fullPath);
      if (entry.isDirectory()) {
        result[`${rel}/`] = "dir";
        walk(fullPath);
      } else if (entry.isSymbolicLink()) {
        result[rel] = `symlink:${NodeFS.readlinkSync(fullPath)}`;
      } else {
        const bytes = NodeFS.readFileSync(fullPath);
        const digest = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
        result[rel] = `${bytes.length}:${digest}`;
      }
    }
  };
  walk(root);
  return result;
}

function createWalSourceHome(homeDirectory: string) {
  const t3Root = NodePath.join(homeDirectory, ".t3");
  const userdata = NodePath.join(t3Root, "userdata");
  NodeFS.mkdirSync(userdata, { recursive: true });

  // Create a live WAL database with uncheckpointed writes (non-empty -wal and live -shm).
  const dbPath = NodePath.join(userdata, "statev2.sqlite");
  const liveWriter = new NodeSqlite.DatabaseSync(dbPath);
  liveWriter.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA wal_autocheckpoint = 0;
    CREATE TABLE orchestration_v2_projection_runs (
      run_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      provider TEXT NOT NULL,
      provider_thread_id TEXT,
      status TEXT NOT NULL,
      requested_at TEXT NOT NULL,
      completed_at TEXT,
      payload_json TEXT NOT NULL
    );
    CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL);
    INSERT INTO notes VALUES (1, 'checkpointed-before-wal');
  `);
  liveWriter.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  // Keep these writes exclusively inside the WAL file (never checkpointed).
  liveWriter.exec(`
    INSERT INTO notes VALUES (2, 'only-in-wal-uncheckpointed');
    INSERT INTO orchestration_v2_projection_runs VALUES (
      'run-live', 'thread-1', 1, 'codex', NULL, 'running',
      '2026-11-27T00:00:00.000Z', NULL,
      '{"id":"run-live","status":"running","completedAt":null}'
    );
    INSERT INTO orchestration_v2_projection_runs VALUES (
      'run-queued', 'thread-1', 2, 'codex', NULL, 'queued',
      '2026-11-27T00:01:00.000Z', NULL,
      '{"id":"run-queued","status":"queued","completedAt":null}'
    );
  `);

  // Settings & preferences (must preserve user's continueThreadsAfterServerUpdate = true).
  const settingsJson = JSON.stringify({
    continueThreadsAfterServerUpdate: true,
    projectSettingsOverrides: {
      "proj-1": { continueThreadsAfterServerUpdate: true },
    },
  });
  NodeFS.writeFileSync(NodePath.join(userdata, "settings.json"), settingsJson);
  NodeFS.writeFileSync(NodePath.join(userdata, "client-settings.json"), '{"theme":"dune-dunes"}');
  NodeFS.writeFileSync(NodePath.join(userdata, "desktop-settings.json"), '{"launchAtLogin":true}');
  NodeFS.writeFileSync(NodePath.join(userdata, "keybindings.json"), "[]");
  NodeFS.writeFileSync(NodePath.join(userdata, "keybindings-migrations"), "v2");

  // Copy-included directories.
  NodeFS.mkdirSync(NodePath.join(userdata, "themes", "dune-dunes"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(userdata, "themes", "dune-dunes", "theme.json"), '{"name":"Dunes"}');
  NodeFS.mkdirSync(NodePath.join(userdata, "theme-backups"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(userdata, "theme-backups", "old.json"), "{}");
  NodeFS.mkdirSync(NodePath.join(userdata, "attachments", "thread-1"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(userdata, "attachments", "thread-1", "img.png"), "png-bytes");
  NodeFS.mkdirSync(NodePath.join(userdata, "browser-artifacts"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(userdata, "browser-artifacts", "shot.png"), "shot-bytes");
  NodeFS.mkdirSync(NodePath.join(userdata, "providers", "antigravity"), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(userdata, "providers", "antigravity", "settings.json"),
    '{"ok":true}',
  );
  NodeFS.symlinkSync(
    NodePath.join(homeDirectory, "nonexistent-gemini-skills"),
    NodePath.join(userdata, "providers", "antigravity", "skills-link"),
  );

  // Secrets: allowed vs excluded.
  const secretsDir = NodePath.join(userdata, "secrets");
  NodeFS.mkdirSync(NodePath.join(secretsDir, "files"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(secretsDir, "files", "item.bin"), "secret-file");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "provider-auth-abc.bin"), "api-key");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "codex-chatgpt-1.bin"), "oauth");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "server-signing-key.bin"), "sign");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "mcp-oauth-signing-key.bin"), "mcp");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "secret-request-salt.bin"), "salt");
  // Must be excluded from secrets.
  NodeFS.writeFileSync(NodePath.join(secretsDir, "cloud-link-ed25519-private-key.bin"), "cloud-key");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "cloud-relay-environment-credential.bin"), "relay");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "cloud-mint-jti-1.bin"), "jti");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "cloud-health-nonce-1.bin"), "nonce");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "peer-link-deadbeef.bin"), "peer");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "dpop-proof-1.bin"), "dpop");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "secret-request-1.bin"), "req");

  // Explicitly skipped identity / Keychain / live runtime files.
  NodeFS.writeFileSync(NodePath.join(userdata, "environment-id"), "env-official-123");
  NodeFS.writeFileSync(NodePath.join(userdata, "anonymous-id"), "anon-official");
  NodeFS.writeFileSync(NodePath.join(userdata, "server-runtime.json"), '{"port":3773}');
  NodeFS.writeFileSync(NodePath.join(userdata, "server-owner.sqlite"), "lock-bytes");
  NodeFS.mkdirSync(NodePath.join(userdata, "relay-clients"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(userdata, "relay-clients", "12345.json"), '{"pid":12345}');
  NodeFS.mkdirSync(NodePath.join(userdata, "clerk"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(userdata, "clerk", "clerk-tokens.json"), "encrypted");
  NodeFS.writeFileSync(NodePath.join(userdata, "saved-environments.json"), "encrypted");
  NodeFS.writeFileSync(NodePath.join(userdata, "connection-catalog.json"), "encrypted");
  NodeFS.mkdirSync(NodePath.join(userdata, "logs"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(userdata, "logs", "server.log"), "big-log");
  NodeFS.mkdirSync(NodePath.join(userdata, "antigravity-tmp"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(userdata, "antigravity-tmp", "tmp.bin"), "tmp");

  // Directories that must remain in-place under ~/.t3 (never copied into ~/.evie).
  for (const name of ["worktrees", "projects", "scratch"]) {
    NodeFS.mkdirSync(NodePath.join(t3Root, name), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(t3Root, name, "keep.txt"), name);
  }
  NodeFS.mkdirSync(NodePath.join(t3Root, "workflows"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(t3Root, "workflows", "nightly.ts"), "export default {};");

  return { t3Root, userdata, dbPath, liveWriter, settingsJson };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Evie first-launch migration", () => {
  it("snapshots a live WAL database into ~/.evie/userdata and stores backups under ~/.evie/backups without mutating ~/.t3", () => {
    const home = makeTempHome();
    const { t3Root, dbPath, liveWriter, settingsJson } = createWalSourceHome(home);
    try {
      assert.isTrue(NodeFS.existsSync(`${dbPath}-wal`));
      assert.isAbove(NodeFS.statSync(`${dbPath}-wal`).size, 0);
      assert.isTrue(NodeFS.existsSync(`${dbPath}-shm`));

      const beforeHashes = hashTree(t3Root);
      const migrated = migrateFirstLaunch(defaultInput(home), {});
      assert.isNotNull(migrated);
      assert.isTrue(migrated.migrated);

      // Source ~/.t3 (including -wal and -shm) must be byte-for-byte identical.
      const afterHashes = hashTree(t3Root);
      assert.deepStrictEqual(afterHashes, beforeHashes);

      const evieRoot = NodePath.join(home, ".evie");
      const evieUserdata = NodePath.join(evieRoot, "userdata");
      const evieDbPath = NodePath.join(evieUserdata, "statev2.sqlite");

      // Snapshot captured uncheckpointed WAL rows, restored WAL mode, and froze active runs.
      using imported = new NodeSqlite.DatabaseSync(evieDbPath, { readOnly: true });
      const journalMode = imported.prepare("PRAGMA journal_mode").get() as { journal_mode: string };
      assert.equal(journalMode.journal_mode.toLowerCase(), "wal");
      const notes = imported.prepare("SELECT id, body FROM notes ORDER BY id").all() as Array<{
        id: number;
        body: string;
      }>;
      assert.deepStrictEqual(
        notes.map((r) => [r.id, r.body]),
        [
          [1, "checkpointed-before-wal"],
          [2, "only-in-wal-uncheckpointed"],
        ],
      );
      const runs = imported
        .prepare("SELECT run_id, status FROM orchestration_v2_projection_runs ORDER BY run_id")
        .all() as Array<{ run_id: string; status: string }>;
      assert.deepStrictEqual(
        runs.map((r) => [r.run_id, r.status]),
        [
          ["run-live", "interrupted"],
          ["run-queued", "cancelled"],
        ],
      );

      // User settings preserve continueThreadsAfterServerUpdate while disabling auto-pull for imported projects.
      const importedSettings = JSON.parse(
        NodeFS.readFileSync(NodePath.join(evieUserdata, "settings.json"), "utf8"),
      ) as {
        continueThreadsAfterServerUpdate: boolean;
        projectSettingsOverrides: Record<string, { continueThreadsAfterServerUpdate?: boolean; defaultAutoPull?: boolean }>;
        projectAutoPullOverrides: Record<string, boolean>;
      };
      assert.equal(importedSettings.continueThreadsAfterServerUpdate, true);
      assert.equal(importedSettings.projectSettingsOverrides["proj-1"]?.continueThreadsAfterServerUpdate, true);
      assert.equal(importedSettings.projectSettingsOverrides["proj-1"]?.defaultAutoPull, false);
      assert.equal(importedSettings.projectAutoPullOverrides["proj-1"], false);
      assert.equal(NodeFS.readFileSync(NodePath.join(t3Root, "userdata", "settings.json"), "utf8"), settingsJson);
      assert.isTrue(NodeFS.existsSync(NodePath.join(evieUserdata, EVIE_FIRST_RECOVERY_MARKER)));

      // Completion marker uses databaseBackup pointing under ~/.evie/backups/ (not userdata/backups).
      const marker = JSON.parse(
        NodeFS.readFileSync(NodePath.join(evieUserdata, EVIE_MIGRATION_COMPLETED_MARKER), "utf8"),
      ) as { interruptedRuns: number; cancelledRuns: number; databaseBackup: string; backup?: string };
      assert.equal(marker.interruptedRuns, 1);
      assert.equal(marker.cancelledRuns, 1);
      assert.isUndefined(marker.backup);
      assert.equal(marker.databaseBackup, migrated.databaseBackup);
      assert.isTrue(marker.databaseBackup.startsWith(NodePath.join(evieRoot, "backups", "t3-import-")));
      assert.isFalse(NodeFS.existsSync(NodePath.join(evieUserdata, "backups")));

      const backupDir = marker.databaseBackup;
      assert.isTrue(NodeFS.existsSync(NodePath.join(backupDir, "statev2.sqlite")));
      assert.isTrue(NodeFS.existsSync(NodePath.join(backupDir, "workflows", "nightly.ts")));
      using rawBackup = new NodeSqlite.DatabaseSync(NodePath.join(backupDir, "statev2.sqlite"), {
        readOnly: true,
      });
      const rawRun = rawBackup
        .prepare("SELECT status FROM orchestration_v2_projection_runs WHERE run_id='run-live'")
        .get() as { status: string };
      assert.equal(rawRun.status, "running");

      // No secrets/ or providers/ login directories are copied into Evie (prevents refresh-token sharing/revocation).
      assert.isFalse(NodeFS.existsSync(NodePath.join(evieUserdata, "secrets")));
      assert.isFalse(NodeFS.existsSync(NodePath.join(evieUserdata, "providers")));

      // Identity, Keychain, and live runtime artifacts excluded (note: logs/ contains evie-migration.log,
      // and server-owner.sqlite is Evie's own ownership lock file created fresh during publication).
      for (const excluded of [
        "environment-id",
        "anonymous-id",
        "server-runtime.json",
        "relay-clients",
        "clerk",
        "saved-environments.json",
        "connection-catalog.json",
        "antigravity-tmp",
      ]) {
        assert.isFalse(NodeFS.existsSync(NodePath.join(evieUserdata, excluded)), `expected ${excluded} skipped`);
      }
      assert.isFalse(NodeFS.existsSync(NodePath.join(evieUserdata, "logs", "server.log")));

      // worktrees/projects/scratch stay in ~/.t3; workflows stay out of active discovery.
      for (const stayInPlace of ["worktrees", "projects", "scratch", "workflows"]) {
        assert.isFalse(NodeFS.existsSync(NodePath.join(evieRoot, stayInPlace)));
      }

      // Second launch must not repeat migration.
      const backupCountBefore = NodeFS.readdirSync(NodePath.join(evieRoot, "backups")).length;
      assert.isFalse(needsFirstLaunchMigration(defaultInput(home), {}));
      assert.isNull(migrateFirstLaunch(defaultInput(home), {}));
      assert.equal(NodeFS.readdirSync(NodePath.join(evieRoot, "backups")).length, backupCountBefore);
    } finally {
      liveWriter.close();
    }
  });

  it("B1: migrates even when target statev2.sqlite already exists without completion marker, moving existing userdata to ~/.evie/backups/pre-import-<ts>/", () => {
    const home = makeTempHome();
    const { t3Root, liveWriter } = createWalSourceHome(home);
    try {
      const evieRoot = NodePath.join(home, ".evie");
      const evieUserdata = NodePath.join(evieRoot, "userdata");
      NodeFS.mkdirSync(evieUserdata, { recursive: true });
      // Simulate an earlier T1 launch that created an empty statev2.sqlite without .migrated-from-t3.json.
      const existingDb = new NodeSqlite.DatabaseSync(NodePath.join(evieUserdata, "statev2.sqlite"));
      existingDb.exec("CREATE TABLE t1_empty (id INTEGER PRIMARY KEY); INSERT INTO t1_empty VALUES (99);");
      existingDb.close();
      NodeFS.writeFileSync(NodePath.join(evieUserdata, "t1-note.txt"), "from-t1-launch");

      assert.isTrue(needsFirstLaunchMigration(defaultInput(home), {}));
      const beforeHashes = hashTree(t3Root);
      const result = migrateFirstLaunch(defaultInput(home), {});
      assert.isNotNull(result);
      assert.isDefined(result.preImportBackup);
      assert.isTrue(
        result.preImportBackup!.startsWith(NodePath.join(evieRoot, "backups", "pre-import-")),
      );
      assert.deepStrictEqual(hashTree(t3Root), beforeHashes);

      // Existing userdata was preserved intact under ~/.evie/backups/pre-import-<ts>/ (never deleted).
      assert.equal(
        NodeFS.readFileSync(NodePath.join(result.preImportBackup!, "t1-note.txt"), "utf8"),
        "from-t1-launch",
      );
      using oldDb = new NodeSqlite.DatabaseSync(
        NodePath.join(result.preImportBackup!, "statev2.sqlite"),
        { readOnly: true },
      );
      const oldRow = oldDb.prepare("SELECT id FROM t1_empty").get() as { id: number };
      assert.equal(oldRow.id, 99);

      // New userdata has the imported T3 history and completion marker.
      using imported = new NodeSqlite.DatabaseSync(NodePath.join(evieUserdata, "statev2.sqlite"), {
        readOnly: true,
      });
      const notes = imported.prepare("SELECT id FROM notes ORDER BY id").all() as Array<{ id: number }>;
      assert.deepStrictEqual(notes.map((r) => r.id), [1, 2]);
      assert.isTrue(NodeFS.existsSync(NodePath.join(evieUserdata, EVIE_MIGRATION_COMPLETED_MARKER)));
      assert.isNull(migrateFirstLaunch(defaultInput(home), {}));
    } finally {
      liveWriter.close();
    }
  });

  it("B1: preserves colliding non-DB items by renaming them aside with warnings instead of throwing", () => {
    const home = makeTempHome();
    const { t3Root, liveWriter } = createWalSourceHome(home);
    try {
      const evieUserdata = NodePath.join(home, ".evie", "userdata");
      NodeFS.mkdirSync(evieUserdata, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(evieUserdata, "custom-note.txt"), "keep-me");
      NodeFS.writeFileSync(NodePath.join(evieUserdata, "settings.json"), '{"conflict":true}');
      NodeFS.writeFileSync(NodePath.join(evieUserdata, "client-settings.json"), '{"conflictClient":true}');

      const beforeHashes = hashTree(t3Root);
      const result = migrateFirstLaunch(defaultInput(home), {});
      assert.isNotNull(result);
      assert.deepStrictEqual(hashTree(t3Root), beforeHashes);

      // Imported settings.json is active; unrelated files stay verbatim; colliding items are renamed aside.
      const activeSettings = JSON.parse(
        NodeFS.readFileSync(NodePath.join(evieUserdata, "settings.json"), "utf8"),
      ) as { continueThreadsAfterServerUpdate?: boolean; conflict?: boolean };
      assert.equal(activeSettings.continueThreadsAfterServerUpdate, true);
      assert.isUndefined(activeSettings.conflict);
      assert.equal(NodeFS.readFileSync(NodePath.join(evieUserdata, "custom-note.txt"), "utf8"), "keep-me");
      const entries = NodeFS.readdirSync(evieUserdata);
      const preservedSettings = entries.find((name) => name.startsWith("settings.json.pre-import-"));
      const preservedClient = entries.find((name) => name.startsWith("client-settings.json.pre-import-"));
      assert.isDefined(preservedSettings);
      assert.isDefined(preservedClient);
      assert.equal(
        NodeFS.readFileSync(NodePath.join(evieUserdata, preservedSettings!), "utf8"),
        '{"conflict":true}',
      );
      assert.equal(
        NodeFS.readFileSync(NodePath.join(evieUserdata, preservedClient!), "utf8"),
        '{"conflictClient":true}',
      );
      assert.isAtLeast(result.warnings.length, 2);
      assert.isTrue(NodeFS.existsSync(migrationLogPath(NodePath.join(home, ".evie"))));
    } finally {
      liveWriter.close();
    }
  });

  it("B2: degrades unrecognized staging directory to a warning without deleting it or blocking startup", () => {
    const home = makeTempHome();
    const { liveWriter } = createWalSourceHome(home);
    try {
      const evieRoot = NodePath.join(home, ".evie");
      const stage = NodePath.join(evieRoot, ".t3-import-staging");
      NodeFS.mkdirSync(stage, { recursive: true });
      // No "owned" marker file — unrecognized directory.
      NodeFS.writeFileSync(NodePath.join(stage, "user-file.txt"), "do-not-delete");

      const result = migrateFirstLaunch(defaultInput(home), {});
      assert.isNotNull(result);
      assert.isTrue(result.warnings.some((w) => w.includes("Unrecognized migration staging")));
      // The unrecognized directory was moved aside under ~/.evie/backups/, never deleted.
      const backups = NodeFS.readdirSync(NodePath.join(evieRoot, "backups"));
      const movedAside = backups.find((name) => name.startsWith("unrecognized-staging-"));
      assert.isDefined(movedAside);
      assert.equal(
        NodeFS.readFileSync(NodePath.join(evieRoot, "backups", movedAside!, "staging", "user-file.txt"), "utf8"),
        "do-not-delete",
      );
      assert.isTrue(NodeFS.existsSync(NodePath.join(evieRoot, "userdata", EVIE_MIGRATION_COMPLETED_MARKER)));
    } finally {
      liveWriter.close();
    }
  });

  it("recovers cleanly from crashes between the two renames (both non-DB previous and pre-existing T1 DB)", () => {
    // Variant A: crash after renaming non-DB destination -> stage/previous, before renaming stage/userdata -> destination.
    {
      const home = makeTempHome();
      const { liveWriter } = createWalSourceHome(home);
      try {
        const evieRoot = NodePath.join(home, ".evie");
        const stage = NodePath.join(evieRoot, ".t3-import-staging");
        const previous = NodePath.join(stage, "previous");
        const stagedNext = NodePath.join(stage, "userdata");
        NodeFS.mkdirSync(previous, { recursive: true });
        NodeFS.mkdirSync(stagedNext, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(stage, "owned"), "1");
        NodeFS.writeFileSync(NodePath.join(previous, "unrelated.txt"), "restored");
        NodeFS.writeFileSync(NodePath.join(stagedNext, EVIE_MIGRATION_COMPLETED_MARKER), "{}");

        const result = migrateFirstLaunch(defaultInput(home), {});
        assert.isNotNull(result);
        assert.isFalse(NodeFS.existsSync(stage));
        assert.equal(
          NodeFS.readFileSync(NodePath.join(evieRoot, "userdata", "unrelated.txt"), "utf8"),
          "restored",
        );
      } finally {
        liveWriter.close();
      }
    }

    // Variant B: crash when previous contained an old unmarked statev2.sqlite (must NOT give up on retry).
    {
      const home = makeTempHome();
      const { liveWriter } = createWalSourceHome(home);
      try {
        const evieRoot = NodePath.join(home, ".evie");
        const stage = NodePath.join(evieRoot, ".t3-import-staging");
        const previous = NodePath.join(stage, "previous");
        NodeFS.mkdirSync(previous, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(stage, "owned"), "1");
        const oldDb = new NodeSqlite.DatabaseSync(NodePath.join(previous, "statev2.sqlite"));
        oldDb.exec("CREATE TABLE legacy_empty (id INTEGER PRIMARY KEY);");
        oldDb.close();

        const result = migrateFirstLaunch(defaultInput(home), {});
        assert.isNotNull(result);
        assert.isDefined(result.preImportBackup);
        assert.isFalse(NodeFS.existsSync(stage));
        using imported = new NodeSqlite.DatabaseSync(
          NodePath.join(evieRoot, "userdata", "statev2.sqlite"),
          { readOnly: true },
        );
        const notes = imported.prepare("SELECT id FROM notes ORDER BY id").all() as Array<{ id: number }>;
        assert.deepStrictEqual(notes.map((r) => r.id), [1, 2]);
      } finally {
        liveWriter.close();
      }
    }
  });

  it("handles continuous writes to the source DB during snapshotDatabase (fails cleanly with guidance, or succeeds once writes stop)", async () => {
    const home = makeTempHome();
    const { dbPath, liveWriter } = createWalSourceHome(home);
    const scratch = NodePath.join(home, "scratch");
    const snapshot = NodePath.join(home, "snapshot.sqlite");
    NodeFS.mkdirSync(scratch, { recursive: true });

    try {
      // 1. Continuous writes on every copy attempt exhaust retries with increasing backoff and clean up.
      let attemptsSeen = 0;
      const recordedDelays: Array<number> = [];
      assert.throws(
        () =>
          snapshotDatabase(dbPath, scratch, snapshot, {
            attempts: 3,
            retryDelaysMs: [15, 40],
            onAttempt: () => {
              attemptsSeen += 1;
            },
            onRetryDelay: (delayMs) => {
              recordedDelays.push(delayMs);
            },
            copyFile: (src, dst, mode) => {
              NodeFS.copyFileSync(src, dst, mode);
              if (src === dbPath) {
                liveWriter
                  .prepare("INSERT INTO notes (body) VALUES (?)")
                  .run(`continuous-${attemptsSeen}`);
              }
            },
          }),
        /请先退出 T3 Code，再点重试/,
      );
      assert.equal(attemptsSeen, 3);
      assert.deepStrictEqual(recordedDelays, [15, 40]);
      assert.isFalse(NodeFS.existsSync(snapshot));
      assert.isFalse(NodeFS.existsSync(NodePath.join(scratch, "statev2.sqlite")));

      // 2. Transient writes that stop before the last retry succeed and pass PRAGMA quick_check.
      let attemptCount = 0;
      snapshotDatabase(dbPath, scratch, snapshot, {
        attempts: 4,
        retryDelaysMs: [5, 10, 20],
        copyFile: (src, dst, mode) => {
          NodeFS.copyFileSync(src, dst, mode);
          if (attemptCount <= 2 && src === dbPath) {
            liveWriter.prepare("INSERT INTO notes (body) VALUES (?)").run(`burst-${attemptCount}`);
          }
        },
        onAttempt: () => {
          attemptCount += 1;
        },
      });
      assert.equal(attemptCount, 3);
      assert.isTrue(NodeFS.existsSync(snapshot));
      using verified = new NodeSqlite.DatabaseSync(snapshot, { readOnly: true });
      const check = verified.prepare("PRAGMA quick_check").get() as { quick_check: string };
      assert.equal(check.quick_check.toLowerCase(), "ok");
      const burstRows = verified
        .prepare("SELECT body FROM notes WHERE body LIKE 'burst-%' ORDER BY body")
        .all() as Array<{ body: string }>;
      assert.deepStrictEqual(
        burstRows.map((row) => row.body),
        ["burst-1", "burst-2"],
      );
      NodeFS.rmSync(snapshot, { force: true });
    } finally {
      liveWriter.close();
    }

    // 3. Real concurrent worker thread hammering WAL writes: snapshot either passes PRAGMA quick_check or throws the retry guidance.
    const stopFlag = new Int32Array(new SharedArrayBuffer(4));
    const readyFlag = new Int32Array(new SharedArrayBuffer(4));
    const writerWorker = new NodeWorkerThreads.Worker(
      `
      const { workerData } = require("node:worker_threads");
      const { DatabaseSync } = require("node:sqlite");
      const stop = new Int32Array(workerData.stopBuf);
      const ready = new Int32Array(workerData.readyBuf);
      const db = new DatabaseSync(workerData.dbPath);
      db.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
      const stmt = db.prepare("INSERT INTO notes (body) VALUES (?)");
      let i = 0;
      Atomics.store(ready, 0, 1);
      Atomics.notify(ready, 0);
      while (Atomics.load(stop, 0) === 0) {
        stmt.run("worker-" + (++i));
      }
      db.close();
      `,
      {
        eval: true,
        workerData: {
          dbPath,
          stopBuf: stopFlag.buffer,
          readyBuf: readyFlag.buffer,
        },
      },
    );
    try {
      Atomics.wait(readyFlag, 0, 0, 2000);
      try {
        snapshotDatabase(dbPath, scratch, snapshot, {
          attempts: 3,
          retryDelaysMs: [5, 10],
        });
        using verified = new NodeSqlite.DatabaseSync(snapshot, { readOnly: true });
        const check = verified.prepare("PRAGMA quick_check").get() as { quick_check: string };
        assert.equal(check.quick_check.toLowerCase(), "ok");
      } catch (error) {
        assert.instanceOf(error, Error);
        assert.include((error as Error).message, "请先退出 T3 Code，再点重试");
        assert.isFalse(NodeFS.existsSync(snapshot));
      }
    } finally {
      Atomics.store(stopFlag, 0, 1);
      await writerWorker.terminate();
    }
  });

  it("handles ENOSPC, VACUUM INTO failure, and PRAGMA quick_check failure cleanly without leaving debris", () => {
    const home = makeTempHome();
    const { t3Root, dbPath, liveWriter } = createWalSourceHome(home);
    try {
      const scratch = NodePath.join(home, "scratch");
      const snapshot = NodePath.join(home, "snapshot.sqlite");
      NodeFS.mkdirSync(scratch, { recursive: true });
      const beforeHashes = hashTree(t3Root);

      // 1. ENOSPC fails fast without retrying 5 times or masking the error code.
      let enospcAttempts = 0;
      let caughtEnospc: unknown;
      try {
        snapshotDatabase(dbPath, scratch, snapshot, {
          attempts: 5,
          retryDelaysMs: [5, 10, 20, 40],
          onAttempt: () => {
            enospcAttempts += 1;
          },
          vacuumInto: () => {
            const err = Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
            throw err;
          },
        });
      } catch (error) {
        caughtEnospc = error;
      }
      assert.equal(enospcAttempts, 1);
      assert.instanceOf(caughtEnospc, Error);
      assert.equal((caughtEnospc as { code?: string }).code, "ENOSPC");
      assert.isFalse(NodeFS.existsSync(snapshot));
      assert.include(
        formatMigrationError(
          { message: (caughtEnospc as Error).message, code: "ENOSPC" },
          "/tmp/evie.log",
          true,
        ),
        "磁盘空间不足",
      );

      // 2. VACUUM INTO transient failure retries and succeeds on later attempt.
      let vacuumCalls = 0;
      snapshotDatabase(dbPath, scratch, snapshot, {
        attempts: 3,
        retryDelaysMs: [5, 10],
        vacuumInto: (local, target) => {
          vacuumCalls += 1;
          if (vacuumCalls === 1) throw new Error("SQLITE_BUSY: database is locked");
          using reader = new NodeSqlite.DatabaseSync(local, { readOnly: true });
          reader.prepare("VACUUM INTO ?").run(target);
        },
      });
      assert.equal(vacuumCalls, 2);
      assert.isTrue(NodeFS.existsSync(snapshot));
      NodeFS.rmSync(snapshot, { force: true });

      // 3. Snapshot failing PRAGMA quick_check retries and surfaces corruption error when persistent.
      let corruptCalls = 0;
      let caughtCorrupt: unknown;
      try {
        snapshotDatabase(dbPath, scratch, snapshot, {
          attempts: 2,
          retryDelaysMs: [5],
          vacuumInto: (_local, target) => {
            corruptCalls += 1;
            NodeFS.writeFileSync(target, "not-a-valid-sqlite-database");
          },
        });
      } catch (error) {
        caughtCorrupt = error;
      }
      assert.equal(corruptCalls, 2);
      assert.instanceOf(caughtCorrupt, Error);
      assert.isFalse(NodeFS.existsSync(snapshot));
      assert.include(
        formatMigrationError({ message: (caughtCorrupt as Error).message }, "/tmp/evie.log", true),
        "已损坏",
      );
      assert.deepStrictEqual(hashTree(t3Root), beforeHashes);
    } finally {
      liveWriter.close();
    }
  });

  it("skips migration for explicit T3CODE_HOME/EVIE_HOME, dev mode, unpackaged mode, or missing source DB", () => {
    const home = makeTempHome();
    const { liveWriter } = createWalSourceHome(home);
    try {
      assert.isNull(migrateFirstLaunch(defaultInput(home), { T3CODE_HOME: NodePath.join(home, ".evie") }));
      assert.isNull(migrateFirstLaunch(defaultInput(home), { EVIE_HOME: NodePath.join(home, ".evie") }));
      assert.isNull(migrateFirstLaunch({ ...defaultInput(home), isDevelopment: true }, {}));
      assert.isNull(migrateFirstLaunch({ ...defaultInput(home), isPackaged: false }, {}));
      assert.isNull(
        migrateFirstLaunch({ ...defaultInput(home), baseDir: NodePath.join(home, "custom-home") }, {}),
      );
      assert.isFalse(NodeFS.existsSync(NodePath.join(home, ".evie")));
    } finally {
      liveWriter.close();
    }

    // No ~/.t3/userdata/statev2.sqlite on a fresh machine.
    const freshHome = makeTempHome();
    assert.isFalse(needsFirstLaunchMigration(defaultInput(freshHome), {}));
    assert.isNull(migrateFirstLaunch(defaultInput(freshHome), {}));
    assert.isFalse(NodeFS.existsSync(NodePath.join(freshHome, ".evie")));
  });

  it.effect("shows progress window, opens logs folder, and allows skipping import to start a blank Evie", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const { liveWriter } = createWalSourceHome(home);
      try {
        const events: Array<string> = [];
        const openedPaths: Array<string> = [];
        const buttonResponses = [2, 1]; // First: Open logs folder; Second: Skip import.
        let shownDetail = "";

        const skipHost: EvieMigrationDialogHost = {
          whenReady: async () => {
            events.push("whenReady");
          },
          getPreferredSystemLanguages: () => ["zh-Hans-CN"],
          showProgressWindow: ({ zh }) => {
            events.push(`progress:open:${zh ? "zh" : "en"}`);
            return {
              close: async () => {
                events.push("progress:close");
              },
            };
          },
          runMigration: async () => {
            events.push("runMigration");
            const err = Object.assign(new Error("ENOSPC: no space left on device"), {
              code: "ENOSPC",
            });
            throw err;
          },
          showMessageBox: async (options) => {
            shownDetail = options.detail ?? "";
            events.push(`dialog:${options.type}:${options.buttons?.join("/")}`);
            return { response: buttonResponses.shift() ?? 3, checkboxChecked: false };
          },
          openPath: async (target) => {
            openedPaths.push(target);
            events.push("openPath");
            return "";
          },
          relaunch: () => events.push("relaunch"),
          quit: () => events.push("quit"),
        };

        // Skipping must succeed (no Effect.interrupt, no quit, no relaunch) so Evie starts blank.
        const skipExit = yield* Effect.exit(
          importBeforeDesktopStartup(defaultInput(home), { env: {}, host: skipHost }),
        );
        assert.isTrue(Exit.isSuccess(skipExit));
        assert.deepStrictEqual(events, [
          "whenReady",
          "progress:open:zh",
          "runMigration",
          "progress:close",
          "dialog:error:重试/跳过导入，以空白 Evie 启动/打开日志所在文件夹/退出",
          "openPath",
          "dialog:error:重试/跳过导入，以空白 Evie 启动/打开日志所在文件夹/退出",
        ]);
        assert.include(shownDetail, "磁盘空间不足");
        assert.include(shownDetail, migrationLogPath(NodePath.join(home, ".evie")));
        assert.include(shownDetail, "pre-import-*");
        assert.include(shownDetail, "跳过标记写入失败");
        assert.deepStrictEqual(openedPaths, [migrationLogDir(NodePath.join(home, ".evie"))]);

        // Skipped marker prevents future automatic migrations and log explains manual re-import.
        const skippedMarker = NodePath.join(home, ".evie", "userdata", EVIE_MIGRATION_SKIPPED_MARKER);
        assert.isTrue(NodeFS.existsSync(skippedMarker));
        const logContent = NodeFS.readFileSync(
          migrationLogPath(NodePath.join(home, ".evie")),
          "utf8",
        );
        assert.include(logContent, EVIE_MIGRATION_SKIPPED_MARKER);
        assert.isFalse(needsFirstLaunchMigration(defaultInput(home), {}));
        assert.isNull(migrateFirstLaunch(defaultInput(home), {}));

        // Removing the skipped marker re-enables automatic migration; Retry triggers relaunch + quit + interrupt.
        NodeFS.rmSync(skippedMarker);
        const retryEvents: Array<string> = [];
        const retryHost: EvieMigrationDialogHost = {
          whenReady: async () => {},
          getPreferredSystemLanguages: () => ["en-US"],
          showProgressWindow: () => ({ close: async () => {} }),
          runMigration: async () => {
            throw new Error("T3 Code 正在写入数据库，请先退出 T3 Code，再点重试。");
          },
          showMessageBox: async (options) => {
            assert.include(options.detail ?? "", "Quit T3 Code first");
            assert.include(options.detail ?? "", "pre-import-*");
            assert.include(options.detail ?? "", "skip marker cannot be saved");
            retryEvents.push(`dialog:${options.buttons?.join("/")}`);
            return { response: 0, checkboxChecked: false };
          },
          relaunch: () => retryEvents.push("relaunch"),
          quit: () => retryEvents.push("quit"),
        };
        const retryExit = yield* Effect.exit(
          importBeforeDesktopStartup(defaultInput(home), { env: {}, host: retryHost }),
        );
        assert.isTrue(Exit.isFailure(retryExit));
        assert.deepStrictEqual(retryEvents, [
          "dialog:Retry/Skip import and start blank Evie/Open logs folder/Quit",
          "relaunch",
          "quit",
        ]);

        // Success flow: shows progress window, runs migration, closes progress window, shows backup path in notice.
        const successEvents: Array<string> = [];
        const shownNotices: Array<{ message: string; detail: string | undefined }> = [];
        const successHost: EvieMigrationDialogHost = {
          whenReady: async () => {
            successEvents.push("whenReady");
          },
          getPreferredSystemLanguages: () => ["en-US"],
          showProgressWindow: ({ zh }) => {
            successEvents.push(`progress:open:${zh ? "zh" : "en"}`);
            return {
              close: async () => {
                successEvents.push("progress:close");
              },
            };
          },
          runMigration: async (inp, env) => {
            successEvents.push("runMigration");
            return migrateFirstLaunch(inp, env);
          },
          showMessageBox: async (options) => {
            successEvents.push("notice");
            shownNotices.push({ message: options.message, detail: options.detail });
            return { response: 0, checkboxChecked: false };
          },
          relaunch: () => {},
          quit: () => {},
        };

        yield* importBeforeDesktopStartup(defaultInput(home), { env: {}, host: successHost });
        assert.deepStrictEqual(successEvents, [
          "whenReady",
          "progress:open:en",
          "runMigration",
          "progress:close",
          "notice",
        ]);
        assert.equal(shownNotices.length, 1);
        assert.include(shownNotices[0]!.detail ?? "", "Automatic pull is disabled for imported projects.");
        assert.include(shownNotices[0]!.detail ?? "", "Codex (ChatGPT), Antigravity, or Cursor");
        assert.include(shownNotices[0]!.detail ?? "", "Pair your phone");
        assert.include(
          shownNotices[0]!.detail ?? "",
          NodePath.join(home, ".evie", "backups", "t3-import-"),
        );
      } finally {
        liveWriter.close();
      }
    }),
  );

  it("Issue 1: recovers interrupted switch without recursive deletion when source DB is temporarily missing, and blocks when both userdata and previous exist", () => {
    // Scenario A: Crash after moving non-DB userdata -> stage/previous (pre-journal layout),
    // then next launch occurs while ~/.t3/userdata/statev2.sqlite is temporarily missing.
    {
      const home = makeTempHome();
      const evieRoot = NodePath.join(home, ".evie");
      const stage = NodePath.join(evieRoot, stageName);
      const previous = NodePath.join(stage, "previous");
      NodeFS.mkdirSync(previous, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(stage, "owned"), "1");
      NodeFS.writeFileSync(NodePath.join(previous, "sole-copy.txt"), "only-user-data");
      NodeFS.mkdirSync(NodePath.join(stage, "userdata"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(stage, "userdata", "partial.txt"), "staged");

      // Even with no ~/.t3 source DB, needsFirstLaunchMigration must be true so recovery runs pre-Clerk.
      assert.isTrue(needsFirstLaunchMigration(defaultInput(home), {}));
      recoverBeforeClerk(defaultInput(home), {});

      // Original data is restored to ~/.evie/userdata; staging is preserved (never recursively deleted).
      assert.equal(
        NodeFS.readFileSync(NodePath.join(evieRoot, "userdata", "sole-copy.txt"), "utf8"),
        "only-user-data",
      );
      assert.isFalse(NodeFS.existsSync(stage));
      const backups = NodeFS.readdirSync(NodePath.join(evieRoot, "backups"));
      const preserved = backups.find((name) => name.startsWith("interrupted-import-"));
      assert.isDefined(preserved);
      assert.equal(
        NodeFS.readFileSync(
          NodePath.join(evieRoot, "backups", preserved!, "staging", "userdata", "partial.txt"),
          "utf8",
        ),
        "staged",
      );
    }

    // Scenario B: Both destination userdata AND previous exist simultaneously -> refuses to delete either.
    {
      const home = makeTempHome();
      const evieRoot = NodePath.join(home, ".evie");
      const stage = NodePath.join(evieRoot, stageName);
      const destination = NodePath.join(evieRoot, "userdata");
      const preImport = NodePath.join(evieRoot, "backups", "pre-import-2026-11-28T00-00-00-000Z");
      NodeFS.mkdirSync(stage, { recursive: true });
      NodeFS.mkdirSync(destination, { recursive: true });
      NodeFS.mkdirSync(preImport, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(stage, "owned"), "import-uuid-1");
      journalSwitch(stage, {
        id: "import-uuid-1",
        previous: NodePath.basename(preImport),
        phase: "publish",
      });
      NodeFS.writeFileSync(NodePath.join(destination, "new-data.txt"), "new");
      NodeFS.writeFileSync(NodePath.join(preImport, "old-data.txt"), "old");

      let caught: unknown;
      try {
        recoverMigration(evieRoot);
      } catch (error) {
        caught = error;
      }
      assert.instanceOf(caught, Error);
      assert.equal((caught as { code?: string }).code, "EVIE_STARTUP_BLOCKED");
      assert.include((caught as Error).message, destination);
      assert.include((caught as Error).message, preImport);
      // Both directories and staging survive untouched.
      assert.equal(NodeFS.readFileSync(NodePath.join(destination, "new-data.txt"), "utf8"), "new");
      assert.equal(NodeFS.readFileSync(NodePath.join(preImport, "old-data.txt"), "utf8"), "old");
      assert.isTrue(NodeFS.existsSync(stage));
    }

    // Scenario C: Target originally had a DB moved to backups/pre-import-*, crash at phase="publish" before rename(next, destination).
    {
      const home = makeTempHome();
      const evieRoot = NodePath.join(home, ".evie");
      const stage = NodePath.join(evieRoot, stageName);
      const preImport = NodePath.join(evieRoot, "backups", "pre-import-2026-11-28T00-00-00-000Z");
      NodeFS.mkdirSync(stage, { recursive: true });
      NodeFS.mkdirSync(preImport, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(stage, "owned"), "import-uuid-2");
      journalSwitch(stage, {
        id: "import-uuid-2",
        previous: NodePath.basename(preImport),
        phase: "publish",
      });
      const existingDb = new NodeSqlite.DatabaseSync(NodePath.join(preImport, "statev2.sqlite"));
      existingDb.exec("CREATE TABLE evie_existing (id INTEGER PRIMARY KEY); INSERT INTO evie_existing VALUES (7);");
      existingDb.close();

      recoverMigration(evieRoot);
      assert.isFalse(NodeFS.existsSync(preImport));
      using restored = new NodeSqlite.DatabaseSync(
        NodePath.join(evieRoot, "userdata", "statev2.sqlite"),
        { readOnly: true },
      );
      assert.deepStrictEqual(
        { ...(restored.prepare("SELECT id FROM evie_existing").get() as { id: number }) },
        { id: 7 },
      );
    }

    // Scenario D: Crash AFTER rename(next, destination) and BEFORE finishStage(stage, id).
    {
      const home = makeTempHome();
      const evieRoot = NodePath.join(home, ".evie");
      const stage = NodePath.join(evieRoot, stageName);
      const destination = NodePath.join(evieRoot, "userdata");
      NodeFS.mkdirSync(stage, { recursive: true });
      NodeFS.mkdirSync(destination, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(stage, "owned"), "import-uuid-3");
      journalSwitch(stage, { id: "import-uuid-3", previous: null, phase: "publish" });
      NodeFS.writeFileSync(
        NodePath.join(destination, EVIE_MIGRATION_COMPLETED_MARKER),
        JSON.stringify({ importId: "import-uuid-3" }),
      );

      assert.isUndefined(recoverMigration(evieRoot));
      assert.isFalse(NodeFS.existsSync(stage));
      assert.isTrue(NodeFS.existsSync(NodePath.join(destination, EVIE_MIGRATION_COMPLETED_MARKER)));
    }
  });

  it.effect(
    "Issue 2: refuses startup before any write when ~/.evie or a nested path symlinks into ~/.t3 (including dangling symlinks)",
    () =>
      Effect.gen(function* () {
        const cases = [
          {
            label: "baseDir symlink to ~/.t3",
            setup: (home: string) => {
              NodeFS.symlinkSync(NodePath.join(home, ".t3"), NodePath.join(home, ".evie"));
            },
          },
          {
            label: "userdata symlink to ~/.t3/userdata",
            setup: (home: string) => {
              NodeFS.mkdirSync(NodePath.join(home, ".evie"), { recursive: true });
              NodeFS.symlinkSync(
                NodePath.join(home, ".t3", "userdata"),
                NodePath.join(home, ".evie", "userdata"),
              );
            },
          },
          {
            label: "dangling logs symlink into ~/.t3/userdata/logs",
            setup: (home: string) => {
              NodeFS.mkdirSync(NodePath.join(home, ".evie", "userdata"), { recursive: true });
              NodeFS.symlinkSync(
                NodePath.join(home, ".t3", "userdata", "nonexistent-logs"),
                NodePath.join(home, ".evie", "userdata", "logs"),
              );
            },
          },
          {
            label: "nested sqlite file symlink into ~/.t3/userdata/statev2.sqlite",
            setup: (home: string) => {
              NodeFS.mkdirSync(NodePath.join(home, ".evie", "userdata"), { recursive: true });
              NodeFS.symlinkSync(
                NodePath.join(home, ".t3", "userdata", "statev2.sqlite"),
                NodePath.join(home, ".evie", "userdata", "statev2.sqlite"),
              );
            },
          },
          {
            label: "top-level worktrees symlink into ~/.t3/worktrees",
            setup: (home: string) => {
              NodeFS.mkdirSync(NodePath.join(home, ".evie"), { recursive: true });
              NodeFS.symlinkSync(
                NodePath.join(home, ".t3", "worktrees"),
                NodePath.join(home, ".evie", "worktrees"),
              );
            },
          },
        ] as const;

        for (const testCase of cases) {
          const home = makeTempHome();
          const { t3Root, liveWriter } = createWalSourceHome(home);
          try {
            testCase.setup(home);
            const beforeHashes = hashTree(t3Root);

            let blockedMessage = "";
            const exit = yield* Effect.exit(
              protectEvieStartup(defaultInput(home), assertSafeEviePaths, (message) => {
                blockedMessage = message;
              }),
            );
            assert.isTrue(Exit.hasInterrupts(exit), testCase.label);
            assert.include(blockedMessage, "T3 Code", testCase.label);
            assert.deepStrictEqual(hashTree(t3Root), beforeHashes, testCase.label);

            const migrateErr = captureThrow(() => {
              migrateFirstLaunch(defaultInput(home), {});
            });
            assert.instanceOf(migrateErr, Error, testCase.label);
            assert.equal((migrateErr as { code?: string }).code, "EVIE_STARTUP_BLOCKED", testCase.label);
            assert.deepStrictEqual(hashTree(t3Root), beforeHashes, testCase.label);
          } finally {
            liveWriter.close();
          }
        }
      }),
  );

  it.effect(
    "Issue 3: refuses to move ~/.evie/userdata while another server holds server-owner.sqlite exclusive lock, then succeeds once released",
    () =>
      Effect.gen(function* () {
        const home = makeTempHome();
        const { liveWriter } = createWalSourceHome(home);
        const evieRoot = NodePath.join(home, ".evie");
        const evieUserdata = NodePath.join(evieRoot, "userdata");
        NodeFS.mkdirSync(evieUserdata, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(evieUserdata, "cli-active.txt"), "in-use");

        const cliOwnerLock = new NodeSqlite.DatabaseSync(
          NodePath.join(evieUserdata, "server-owner.sqlite"),
        );
        let cliLockOpen = true;
        try {
          cliOwnerLock.exec("BEGIN EXCLUSIVE");

          // Direct migration call throws EVIE_STARTUP_BLOCKED and does not move or mutate userdata.
          const caught = captureThrow(() => {
            migrateFirstLaunch(defaultInput(home), {});
          });
          assert.instanceOf(caught, Error);
          assert.equal((caught as { code?: string }).code, "EVIE_STARTUP_BLOCKED");
          assert.include((caught as Error).message, "Evie 命令行服务");
          assert.isFalse(NodeFS.existsSync(NodePath.join(evieRoot, stageName)));
          assert.isFalse(NodeFS.existsSync(NodePath.join(evieRoot, "backups")));
          assert.equal(NodeFS.readFileSync(NodePath.join(evieUserdata, "cli-active.txt"), "utf8"), "in-use");

          // Dialog host shows a Quit-only error box, quits, and does not write a log or skipped marker into userdata.
          const dialogEvents: Array<string> = [];
          const exit = yield* Effect.exit(
            importBeforeDesktopStartup(defaultInput(home), {
              env: {},
              host: {
                whenReady: async () => {},
                getPreferredSystemLanguages: () => ["zh-CN"],
                showProgressWindow: () => ({ close: async () => {} }),
                runMigration: async (inp, env) => migrateFirstLaunch(inp, env),
                showMessageBox: async (options) => {
                  dialogEvents.push(`${options.type}:${options.buttons?.join("/")}:${options.message}`);
                  return { response: 0, checkboxChecked: false };
                },
                relaunch: () => dialogEvents.push("relaunch"),
                quit: () => dialogEvents.push("quit"),
              },
            }),
          );
          assert.isTrue(Exit.hasInterrupts(exit));
          assert.equal(dialogEvents.length, 2);
          assert.include(dialogEvents[0]!, "error:退出:");
          assert.include(dialogEvents[0]!, "Evie 命令行服务");
          assert.equal(dialogEvents[1], "quit");
          assert.isFalse(NodeFS.existsSync(NodePath.join(evieUserdata, EVIE_MIGRATION_SKIPPED_MARKER)));
          assert.isFalse(NodeFS.existsSync(migrationLogPath(evieRoot)));

          // Once the CLI server releases server-owner.sqlite, migration succeeds cleanly.
          cliOwnerLock.close();
          cliLockOpen = false;
          const result = migrateFirstLaunch(defaultInput(home), {});
          assert.isNotNull(result);
          assert.equal(NodeFS.readFileSync(NodePath.join(evieUserdata, "cli-active.txt"), "utf8"), "in-use");
        } finally {
          if (cliLockOpen) cliOwnerLock.close();
          liveWriter.close();
        }
      }),
  );

  it.effect(
    "Issue 4: retries snapshot + attachment copy when an attachment is missing transiently, ignores deleted-thread attachments, and logs/notifies persistent missing attachments",
    () =>
      Effect.gen(function* () {
        // Part A: Transient missing attachment succeeds on retry; deleted thread's cleaned-up attachment is ignored.
        {
          const home = makeTempHome();
          const { userdata, liveWriter } = createWalSourceHome(home);
          try {
            liveWriter.exec(`
              CREATE TABLE orchestration_v2_projection_threads (
                thread_id TEXT PRIMARY KEY,
                project_id TEXT,
                deleted_at TEXT,
                payload_json TEXT NOT NULL
              );
              CREATE TABLE orchestration_v2_projection_messages (
                message_id TEXT PRIMARY KEY,
                thread_id TEXT NOT NULL,
                streaming INTEGER NOT NULL DEFAULT 0,
                payload_json TEXT NOT NULL
              );
              INSERT INTO orchestration_v2_projection_threads VALUES ('thread-live', 'proj-1', NULL, '{}');
              INSERT INTO orchestration_v2_projection_threads VALUES ('thread-deleted', 'proj-1', '2026-11-26T00:00:00.000Z', '{}');
              INSERT INTO orchestration_v2_projection_messages VALUES (
                'msg-live', 'thread-live', 0,
                '{"attachments":[{"id":"att-transient","type":"image","name":"shot.png","mimeType":"image/png","sizeBytes":5}]}'
              );
              INSERT INTO orchestration_v2_projection_messages VALUES (
                'msg-deleted', 'thread-deleted', 0,
                '{"attachments":[{"id":"att-cleaned-up","type":"image","name":"old.png","mimeType":"image/png","sizeBytes":9}]}'
              );
            `);

            let snapshotCalls = 0;
            const result = migrateFirstLaunch(defaultInput(home), {}, {
              snapshotOptions: {
                onAttempt: () => {
                  snapshotCalls += 1;
                  if (snapshotCalls === 2) {
                    NodeFS.writeFileSync(
                      NodePath.join(userdata, "attachments", "att-transient.png"),
                      "12345",
                    );
                  }
                },
              },
            });
            assert.isNotNull(result);
            assert.equal(snapshotCalls, 2);
            assert.deepStrictEqual(result.missingAttachments, []);
          } finally {
            liveWriter.close();
          }
        }

        // Part B: Persistent missing attachment retries 3 times, still imports, and reports it in log, marker, and completion dialog.
        {
          const home = makeTempHome();
          const { liveWriter } = createWalSourceHome(home);
          try {
            liveWriter.exec(`
              CREATE TABLE orchestration_v2_projection_messages (
                message_id TEXT PRIMARY KEY,
                thread_id TEXT NOT NULL,
                streaming INTEGER NOT NULL DEFAULT 0,
                payload_json TEXT NOT NULL
              );
              INSERT INTO orchestration_v2_projection_messages VALUES (
                'msg-missing', 'thread-1', 0,
                '{"attachments":[{"id":"att-gone","type":"file","name":"report.pdf","mimeType":"application/pdf","sizeBytes":42}]}'
              );
            `);

            let snapshotCalls = 0;
            let noticeDetail = "";
            yield* importBeforeDesktopStartup(defaultInput(home), {
              env: {},
              host: {
                whenReady: async () => {},
                getPreferredSystemLanguages: () => ["zh-Hans-CN"],
                showProgressWindow: () => ({ close: async () => {} }),
                runMigration: async (inp, env) =>
                  migrateFirstLaunch(inp, env, {
                    snapshotOptions: {
                      onAttempt: () => {
                        snapshotCalls += 1;
                      },
                    },
                  }),
                showMessageBox: async (options) => {
                  noticeDetail = options.detail ?? "";
                  return { response: 0, checkboxChecked: false };
                },
                relaunch: () => {},
                quit: () => {},
              },
            });
            assert.equal(snapshotCalls, 3);
            assert.include(noticeDetail, "att-gone.pdf");
            assert.include(noticeDetail, "以下附件缺失");
            const logText = NodeFS.readFileSync(
              migrationLogPath(NodePath.join(home, ".evie")),
              "utf8",
            );
            assert.include(logText, "WARN: Missing attachment: att-gone.pdf");
            const marker = JSON.parse(
              NodeFS.readFileSync(
                NodePath.join(home, ".evie", "userdata", EVIE_MIGRATION_COMPLETED_MARKER),
                "utf8",
              ),
            ) as { missingAttachments: string[] };
            assert.deepStrictEqual(marker.missingAttachments, ["att-gone.pdf"]);
          } finally {
            liveWriter.close();
          }
        }
      }),
  );

  it.effect(
    "Issue 5: disables auto-pull for all imported projects in Evie settings.json without mutating ~/.t3, and announces it in completion notice",
    () =>
      Effect.gen(function* () {
        const home = makeTempHome();
        const { userdata, liveWriter } = createWalSourceHome(home);
        try {
          liveWriter.exec(`
            CREATE TABLE projection_projects (
              project_id TEXT PRIMARY KEY,
              auto_pull INTEGER NOT NULL DEFAULT 0
            );
            INSERT INTO projection_projects VALUES ('proj-db-only', 1);
            INSERT INTO projection_projects VALUES ('proj-enabled', 0);
          `);
          const sourceSettings = JSON.stringify(
            {
              defaultAutoPull: true,
              continueThreadsAfterServerUpdate: true,
              projectSettingsOverrides: {
                "proj-enabled": { defaultAutoPull: true, responseStreamingMode: "token" },
              },
              projectAutoPullOverrides: {
                "proj-legacy": true,
              },
            },
            null,
            2,
          );
          NodeFS.writeFileSync(NodePath.join(userdata, "settings.json"), sourceSettings);

          let zhNotice = "";
          yield* importBeforeDesktopStartup(defaultInput(home), {
            env: {},
            host: {
              whenReady: async () => {},
              getPreferredSystemLanguages: () => ["zh-CN"],
              showProgressWindow: () => ({ close: async () => {} }),
              runMigration: async (inp, env) => migrateFirstLaunch(inp, env),
              showMessageBox: async (options) => {
                zhNotice = options.detail ?? "";
                return { response: 0, checkboxChecked: false };
              },
              relaunch: () => {},
              quit: () => {},
            },
          });

          // Source settings untouched.
          assert.equal(NodeFS.readFileSync(NodePath.join(userdata, "settings.json"), "utf8"), sourceSettings);
          assert.include(zhNotice, "导入的项目已关闭自动拉取。");

          const evieSettings = JSON.parse(
            NodeFS.readFileSync(NodePath.join(home, ".evie", "userdata", "settings.json"), "utf8"),
          ) as {
            defaultAutoPull: boolean;
            continueThreadsAfterServerUpdate: boolean;
            projectSettingsOverrides: Record<string, Record<string, unknown>>;
            projectAutoPullOverrides: Record<string, boolean>;
          };
          assert.equal(evieSettings.defaultAutoPull, true);
          assert.equal(evieSettings.continueThreadsAfterServerUpdate, true);
          for (const id of ["proj-db-only", "proj-enabled", "proj-legacy"]) {
            assert.equal(evieSettings.projectSettingsOverrides[id]?.defaultAutoPull, false, id);
            assert.equal(evieSettings.projectAutoPullOverrides[id], false, id);
          }
          assert.equal(evieSettings.projectSettingsOverrides["proj-enabled"]?.responseStreamingMode, "token");
        } finally {
          liveWriter.close();
        }
      }),
  );

  it.effect(
    "Issue 6: excludes all provider credentials, providers/ login directories, and shared secrets, and lists providers to re-login in completion notice",
    () =>
      Effect.gen(function* () {
        const home = makeTempHome();
        const { userdata, liveWriter } = createWalSourceHome(home);
        try {
          NodeFS.mkdirSync(NodePath.join(userdata, "providers", "codex", "work", "shadow"), {
            recursive: true,
          });
          NodeFS.writeFileSync(
            NodePath.join(userdata, "providers", "codex", "work", "shadow", "auth.json"),
            '{"refresh_token":"rotate-me"}',
          );
          NodeFS.mkdirSync(
            NodePath.join(userdata, "providers", "antigravity", "hash-1", "antigravity-acp"),
            { recursive: true },
          );
          NodeFS.writeFileSync(
            NodePath.join(
              userdata,
              "providers",
              "antigravity",
              "hash-1",
              "antigravity-acp",
              "acp_token.json",
            ),
            '{"refresh_token":"google-rotate"}',
          );

          let zhNotice = "";
          yield* importBeforeDesktopStartup(defaultInput(home), {
            env: {},
            host: {
              whenReady: async () => {},
              getPreferredSystemLanguages: () => ["zh-CN"],
              showProgressWindow: () => ({ close: async () => {} }),
              runMigration: async (inp, env) => migrateFirstLaunch(inp, env),
              showMessageBox: async (options) => {
                zhNotice = options.detail ?? "";
                return { response: 0, checkboxChecked: false };
              },
              relaunch: () => {},
              quit: () => {},
            },
          });

          const evieUserdata = NodePath.join(home, ".evie", "userdata");
          assert.isFalse(NodeFS.existsSync(NodePath.join(evieUserdata, "secrets")));
          assert.isFalse(NodeFS.existsSync(NodePath.join(evieUserdata, "providers")));
          assert.include(zhNotice, "Codex（ChatGPT 登录）");
          assert.include(zhNotice, "Antigravity");
          assert.include(zhNotice, "Cursor");
        } finally {
          liveWriter.close();
        }
      }),
  );

  it.effect(
    "prevents app before-quit while migration progress window is open and releases the guard after close",
    () =>
      Effect.gen(function* () {
        const home = makeTempHome();
        const { liveWriter } = createWalSourceHome(home);
        try {
          const fakeApp = new NodeEvents.EventEmitter();
          let quitPreventedDuringMigration = false;

          yield* importBeforeDesktopStartup(defaultInput(home), {
            env: {},
            host: {
              whenReady: async () => {},
              getPreferredSystemLanguages: () => ["zh-CN"],
              showProgressWindow: () => {
                const release = guardMigrationQuit(fakeApp as unknown as Parameters<typeof guardMigrationQuit>[0]);
                return {
                  close: async () => {
                    release();
                  },
                };
              },
              runMigration: async (inp, env) => {
                const event = {
                  defaultPrevented: false,
                  preventDefault() {
                    this.defaultPrevented = true;
                  },
                };
                fakeApp.emit("before-quit", event);
                quitPreventedDuringMigration = event.defaultPrevented;
                return migrateFirstLaunch(inp, env);
              },
              showMessageBox: async () => ({ response: 0, checkboxChecked: false }),
              relaunch: () => {},
              quit: () => {},
            },
          });

          assert.isTrue(quitPreventedDuringMigration);

          // After progress window closes, before-quit must no longer be prevented.
          const afterEvent = {
            defaultPrevented: false,
            preventDefault() {
              this.defaultPrevented = true;
            },
          };
          fakeApp.emit("before-quit", afterEvent);
          assert.isFalse(afterEvent.defaultPrevented);
          assert.equal(fakeApp.listenerCount("before-quit"), 0);
        } finally {
          liveWriter.close();
        }
      }),
  );
});
