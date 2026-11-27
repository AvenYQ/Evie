// @effect-diagnostics nodeBuiltinImport:off -- First-launch migration operates synchronously on temporary filesystem fixtures.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { assert, describe, it } from "@effect/vitest";
import { EVIE_FIRST_RECOVERY_MARKER } from "@t3tools/shared/evieIdentity";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { afterEach } from "vite-plus/test";

import { migrateFirstLaunch, type EvieMigrationInput } from "./evieFirstLaunchMigration.ts";
import {
  importBeforeDesktopStartup,
  type EvieMigrationDialogHost,
} from "./evieMigrationDialog.ts";

const tempDirs: Array<string> = [];

function makeTempHome(): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "evie-first-launch-"));
  tempDirs.push(dir);
  return dir;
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
  it("snapshots a live WAL database without mutating a single byte of ~/.t3 (including -wal and -shm)", () => {
    const home = makeTempHome();
    const { t3Root, dbPath, liveWriter, settingsJson } = createWalSourceHome(home);
    try {
      assert.isTrue(NodeFS.existsSync(`${dbPath}-wal`));
      assert.isAbove(NodeFS.statSync(`${dbPath}-wal`).size, 0);
      assert.isTrue(NodeFS.existsSync(`${dbPath}-shm`));

      const beforeHashes = hashTree(t3Root);
      const migrated = migrateFirstLaunch(defaultInput(home), {});
      assert.isTrue(migrated);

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

      // User settings are not permanently rewritten; one-shot recovery marker is created.
      assert.equal(NodeFS.readFileSync(NodePath.join(evieUserdata, "settings.json"), "utf8"), settingsJson);
      assert.isTrue(NodeFS.existsSync(NodePath.join(evieUserdata, EVIE_FIRST_RECOVERY_MARKER)));

      // Completion marker + backup (with raw un-frozen DB and workflows) exist.
      const marker = JSON.parse(
        NodeFS.readFileSync(NodePath.join(evieUserdata, ".migrated-from-t3.json"), "utf8"),
      ) as { interruptedRuns: number; cancelledRuns: number; backup: string };
      assert.equal(marker.interruptedRuns, 1);
      assert.equal(marker.cancelledRuns, 1);
      const backupDir = NodePath.join(evieUserdata, marker.backup);
      assert.isTrue(NodeFS.existsSync(NodePath.join(backupDir, "statev2.sqlite")));
      assert.isTrue(NodeFS.existsSync(NodePath.join(backupDir, "workflows", "nightly.ts")));
      using rawBackup = new NodeSqlite.DatabaseSync(NodePath.join(backupDir, "statev2.sqlite"), {
        readOnly: true,
      });
      const rawRun = rawBackup
        .prepare("SELECT status FROM orchestration_v2_projection_runs WHERE run_id='run-live'")
        .get() as { status: string };
      assert.equal(rawRun.status, "running");

      // Secrets allowlist copied; cloud/peer/replay secrets excluded.
      const evieSecrets = NodePath.join(evieUserdata, "secrets");
      assert.equal(NodeFS.statSync(evieSecrets).mode & 0o777, 0o700);
      assert.isTrue(NodeFS.existsSync(NodePath.join(evieSecrets, "provider-auth-abc.bin")));
      assert.isTrue(NodeFS.existsSync(NodePath.join(evieSecrets, "codex-chatgpt-1.bin")));
      assert.isTrue(NodeFS.existsSync(NodePath.join(evieSecrets, "server-signing-key.bin")));
      assert.isTrue(NodeFS.existsSync(NodePath.join(evieSecrets, "mcp-oauth-signing-key.bin")));
      assert.isTrue(NodeFS.existsSync(NodePath.join(evieSecrets, "secret-request-salt.bin")));
      assert.isTrue(NodeFS.existsSync(NodePath.join(evieSecrets, "files", "item.bin")));
      for (const excluded of [
        "cloud-link-ed25519-private-key.bin",
        "cloud-relay-environment-credential.bin",
        "cloud-mint-jti-1.bin",
        "cloud-health-nonce-1.bin",
        "peer-link-deadbeef.bin",
        "dpop-proof-1.bin",
        "secret-request-1.bin",
      ]) {
        assert.isFalse(NodeFS.existsSync(NodePath.join(evieSecrets, excluded)), `expected ${excluded} excluded`);
      }

      // Identity, Keychain, and live runtime artifacts excluded.
      for (const excluded of [
        "environment-id",
        "anonymous-id",
        "server-runtime.json",
        "server-owner.sqlite",
        "relay-clients",
        "clerk",
        "saved-environments.json",
        "connection-catalog.json",
        "logs",
        "antigravity-tmp",
      ]) {
        assert.isFalse(NodeFS.existsSync(NodePath.join(evieUserdata, excluded)), `expected ${excluded} skipped`);
      }

      // Symlinks inside providers were skipped; regular files were copied.
      assert.isTrue(
        NodeFS.existsSync(NodePath.join(evieUserdata, "providers", "antigravity", "settings.json")),
      );
      assert.isUndefined(
        NodeFS.lstatSync(NodePath.join(evieUserdata, "providers", "antigravity", "skills-link"), {
          throwIfNoEntry: false,
        }),
      );

      // worktrees/projects/scratch stay in ~/.t3; workflows stay out of active discovery.
      for (const stayInPlace of ["worktrees", "projects", "scratch", "workflows"]) {
        assert.isFalse(NodeFS.existsSync(NodePath.join(evieRoot, stayInPlace)));
      }

      // Second launch must not repeat migration.
      const backupCountBefore = NodeFS.readdirSync(NodePath.join(evieUserdata, "backups")).length;
      assert.isFalse(migrateFirstLaunch(defaultInput(home), {}));
      assert.equal(NodeFS.readdirSync(NodePath.join(evieUserdata, "backups")).length, backupCountBefore);
    } finally {
      liveWriter.close();
    }
  });

  it("skips migration for explicit T3CODE_HOME/EVIE_HOME, dev mode, unpackaged mode, or missing source DB", () => {
    const home = makeTempHome();
    const { liveWriter } = createWalSourceHome(home);
    try {
      assert.isFalse(migrateFirstLaunch(defaultInput(home), { T3CODE_HOME: NodePath.join(home, ".evie") }));
      assert.isFalse(migrateFirstLaunch(defaultInput(home), { EVIE_HOME: NodePath.join(home, ".evie") }));
      assert.isFalse(
        migrateFirstLaunch({ ...defaultInput(home), isDevelopment: true }, {}),
      );
      assert.isFalse(
        migrateFirstLaunch({ ...defaultInput(home), isPackaged: false }, {}),
      );
      assert.isFalse(
        migrateFirstLaunch({ ...defaultInput(home), baseDir: NodePath.join(home, "custom-home") }, {}),
      );
      assert.isFalse(NodeFS.existsSync(NodePath.join(home, ".evie")));
    } finally {
      liveWriter.close();
    }

    // No ~/.t3/userdata/statev2.sqlite on a fresh machine.
    const freshHome = makeTempHome();
    assert.isFalse(migrateFirstLaunch(defaultInput(freshHome), {}));
    assert.isFalse(NodeFS.existsSync(NodePath.join(freshHome, ".evie")));
  });

  it("cleans up staging and preserves pre-existing files on mid-flight failure, then succeeds on retry", () => {
    const home = makeTempHome();
    const { t3Root, liveWriter } = createWalSourceHome(home);
    try {
      const evieUserdata = NodePath.join(home, ".evie", "userdata");
      NodeFS.mkdirSync(evieUserdata, { recursive: true });
      // Existing unrelated file should be preserved; conflicting settings.json should abort cleanly.
      NodeFS.writeFileSync(NodePath.join(evieUserdata, "custom-note.txt"), "keep-me");
      NodeFS.writeFileSync(NodePath.join(evieUserdata, "settings.json"), '{"conflict":true}');

      const beforeHashes = hashTree(t3Root);
      assert.throws(
        () => migrateFirstLaunch(defaultInput(home), {}),
        /Existing Evie data conflicts with the import/,
      );

      // Staging cleaned up, no completion marker, no statev2.sqlite, existing files intact, source untouched.
      assert.isFalse(NodeFS.existsSync(NodePath.join(home, ".evie", ".t3-import-staging")));
      assert.isFalse(NodeFS.existsSync(NodePath.join(evieUserdata, ".migrated-from-t3.json")));
      assert.isFalse(NodeFS.existsSync(NodePath.join(evieUserdata, "statev2.sqlite")));
      assert.equal(NodeFS.readFileSync(NodePath.join(evieUserdata, "custom-note.txt"), "utf8"), "keep-me");
      assert.deepStrictEqual(hashTree(t3Root), beforeHashes);

      // Removing the conflicting file allows a clean retry while keeping unrelated files.
      NodeFS.rmSync(NodePath.join(evieUserdata, "settings.json"));
      assert.isTrue(migrateFirstLaunch(defaultInput(home), {}));
      assert.equal(NodeFS.readFileSync(NodePath.join(evieUserdata, "custom-note.txt"), "utf8"), "keep-me");
      assert.isTrue(NodeFS.existsSync(NodePath.join(evieUserdata, ".migrated-from-t3.json")));
    } finally {
      liveWriter.close();
    }
  });

  it("recovers from an interrupted staging directory with a moved previous userdata directory", () => {
    const home = makeTempHome();
    const { liveWriter } = createWalSourceHome(home);
    try {
      const evieRoot = NodePath.join(home, ".evie");
      const stage = NodePath.join(evieRoot, ".t3-import-staging");
      const previous = NodePath.join(stage, "previous");
      NodeFS.mkdirSync(previous, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(stage, "owned"), "1");
      NodeFS.writeFileSync(NodePath.join(previous, "unrelated.txt"), "restored");

      assert.isTrue(migrateFirstLaunch(defaultInput(home), {}));
      assert.isFalse(NodeFS.existsSync(stage));
      assert.equal(
        NodeFS.readFileSync(NodePath.join(evieRoot, "userdata", "unrelated.txt"), "utf8"),
        "restored",
      );
    } finally {
      liveWriter.close();
    }
  });

  it.effect("shows bilingual pairing notice once on success and retry/quit error dialog on failure", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const { liveWriter } = createWalSourceHome(home);
      try {
        // 1. Failure dialog: Retry triggers relaunch + quit + fiber interrupt.
        const conflictDir = NodePath.join(home, ".evie", "userdata");
        NodeFS.mkdirSync(conflictDir, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(conflictDir, "settings.json"), "{}");

        const failureCalls: Array<string> = [];
        const failureHost: EvieMigrationDialogHost = {
          whenReady: () => Promise.resolve(),
          getPreferredSystemLanguages: () => ["zh-Hans-CN"],
          showMessageBox: async (options) => {
            failureCalls.push(`${options.type}:${options.message}:${options.buttons?.join("/")}`);
            return { response: 0, checkboxChecked: false };
          },
          relaunch: () => failureCalls.push("relaunch"),
          quit: () => failureCalls.push("quit"),
        };

        const failedExit = yield* Effect.exit(
          importBeforeDesktopStartup(defaultInput(home), { env: {}, host: failureHost }),
        );
        assert.isTrue(Exit.isFailure(failedExit));
        assert.deepStrictEqual(failureCalls, [
          "error:导入 T3 历史失败。:重试/退出",
          "relaunch",
          "quit",
        ]);

        // 2. Success dialog (English): resolves after whenReady without blocking pre-ready setup.
        NodeFS.rmSync(NodePath.join(conflictDir, "settings.json"));
        let resolveReady!: () => void;
        const readyPromise = new Promise<void>((resolve) => {
          resolveReady = resolve;
        });
        let resolveNotice!: () => void;
        const noticePromise = new Promise<void>((resolve) => {
          resolveNotice = resolve;
        });
        const shownNotices: Array<{ message: string; detail: string | undefined }> = [];
        const successHost: EvieMigrationDialogHost = {
          whenReady: () => readyPromise,
          getPreferredSystemLanguages: () => ["en-US"],
          showMessageBox: async (options) => {
            shownNotices.push({ message: options.message, detail: options.detail });
            resolveNotice();
            return { response: 0, checkboxChecked: false };
          },
          relaunch: () => {},
          quit: () => {},
        };

        yield* importBeforeDesktopStartup(defaultInput(home), { env: {}, host: successHost });
        assert.equal(shownNotices.length, 0);
        resolveReady();
        yield* Effect.promise(() => noticePromise);
        assert.equal(shownNotices.length, 1);
        assert.include(shownNotices[0]!.detail ?? "", "Pair your phone");
      } finally {
        liveWriter.close();
      }
    }),
  );
});
