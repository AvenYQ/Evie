// oxlint-disable effecttsgo/node-builtin-import -- First-launch migration tests operate on temporary filesystem fixtures.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { assert, describe, it } from "@effect/vitest";
import { EVIE_FIRST_RECOVERY_MARKER } from "@t3tools/shared/evieIdentity";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { afterEach } from "vite-plus/test";

import {
  firstLaunchAction,
  migrateFirstLaunch,
  type EvieMigrationInput,
} from "./evieFirstLaunchMigration.ts";
import {
  guardMigrationQuit,
  importBeforeDesktopStartup,
  protectEvieStartup,
  type EvieMigrationDialogHost,
} from "./evieMigrationDialog.ts";
import { assertSafeEviePaths, publishStage, stageOwner, stagePrefix } from "./evieImportPaths.ts";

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
    appDataDirectory: NodePath.join(homeDirectory, "Library", "Application Support"),
    platform: HostProcess.Platform.defaultValue(),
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
  NodeFS.writeFileSync(
    NodePath.join(userdata, "themes", "dune-dunes", "theme.json"),
    '{"name":"Dunes"}',
  );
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

  // Store fixture credentials in the excluded directories.
  const secretsDir = NodePath.join(userdata, "secrets");
  NodeFS.mkdirSync(NodePath.join(secretsDir, "files"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(secretsDir, "files", "item.bin"), "secret-file");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "provider-auth-abc.bin"), "api-key");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "codex-chatgpt-1.bin"), "oauth");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "server-signing-key.bin"), "sign");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "mcp-oauth-signing-key.bin"), "mcp");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "secret-request-salt.bin"), "salt");
  // Must be excluded from secrets.
  NodeFS.writeFileSync(
    NodePath.join(secretsDir, "cloud-link-ed25519-private-key.bin"),
    "cloud-key",
  );
  NodeFS.writeFileSync(
    NodePath.join(secretsDir, "cloud-relay-environment-credential.bin"),
    "relay",
  );
  NodeFS.writeFileSync(NodePath.join(secretsDir, "cloud-mint-jti-1.bin"), "jti");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "cloud-health-nonce-1.bin"), "nonce");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "peer-link-deadbeef.bin"), "peer");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "dpop-proof-1.bin"), "dpop");
  NodeFS.writeFileSync(NodePath.join(secretsDir, "secret-request-1.bin"), "req");

  // Explicitly skipped identity / Keychain / live runtime files.
  NodeFS.writeFileSync(NodePath.join(userdata, "environment-id"), "env-official-123");
  NodeFS.writeFileSync(NodePath.join(userdata, "anonymous-id"), "anon-official");
  NodeFS.writeFileSync(NodePath.join(userdata, "server-runtime.json"), '{"port":3773}');
  NodeFS.writeFileSync(NodePath.join(userdata, "server-owner.sqlite"), "");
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
        projectSettingsOverrides: Record<
          string,
          { continueThreadsAfterServerUpdate?: boolean; defaultAutoPull?: boolean }
        >;
        projectAutoPullOverrides: Record<string, boolean>;
      };
      assert.equal(importedSettings.continueThreadsAfterServerUpdate, true);
      assert.equal(
        importedSettings.projectSettingsOverrides["proj-1"]?.continueThreadsAfterServerUpdate,
        true,
      );
      assert.equal(importedSettings.projectSettingsOverrides["proj-1"]?.defaultAutoPull, false);
      assert.equal(importedSettings.projectAutoPullOverrides["proj-1"], false);
      assert.equal(
        NodeFS.readFileSync(NodePath.join(t3Root, "userdata", "settings.json"), "utf8"),
        settingsJson,
      );
      assert.isTrue(NodeFS.existsSync(NodePath.join(evieUserdata, EVIE_FIRST_RECOVERY_MARKER)));

      assert.equal(migrated.interruptedRuns, 1);
      assert.equal(migrated.cancelledRuns, 1);
      const backupDir = migrated.databaseBackup;
      assert.isTrue(backupDir.startsWith(NodePath.join(evieRoot, "backups", "t3-import-")));
      assert.deepEqual(
        hashTree(NodePath.join(evieUserdata, "attachments")),
        hashTree(NodePath.join(t3Root, "userdata", "attachments")),
      );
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

      // Identity, Keychain, and runtime files remain local to T3 Code.
      for (const excluded of [
        "environment-id",
        "anonymous-id",
        "server-runtime.json",
        "server-owner.sqlite",
        "relay-clients",
        "clerk",
        "saved-environments.json",
        "connection-catalog.json",
        "antigravity-tmp",
      ]) {
        assert.isFalse(
          NodeFS.existsSync(NodePath.join(evieUserdata, excluded)),
          `expected ${excluded} skipped`,
        );
      }
      assert.isFalse(NodeFS.existsSync(NodePath.join(evieUserdata, "logs", "server.log")));

      // worktrees/projects/scratch stay in ~/.t3; workflows stay out of active discovery.
      for (const stayInPlace of ["worktrees", "projects", "scratch", "workflows"]) {
        assert.isFalse(NodeFS.existsSync(NodePath.join(evieRoot, stayInPlace)));
      }

      // Second launch must not repeat migration.
      const backupCountBefore = NodeFS.readdirSync(NodePath.join(evieRoot, "backups")).length;
      assert.equal(firstLaunchAction(defaultInput(home), {}), "notice");
      assert.isNull(migrateFirstLaunch(defaultInput(home), {}));
      assert.equal(
        NodeFS.readdirSync(NodePath.join(evieRoot, "backups")).length,
        backupCountBefore,
      );
    } finally {
      liveWriter.close();
    }
  });

  it("skips migration for explicit T3CODE_HOME/EVIE_HOME, dev mode, unpackaged mode, or missing source DB", () => {
    const home = makeTempHome();
    const { liveWriter } = createWalSourceHome(home);
    try {
      assert.isNull(
        migrateFirstLaunch(defaultInput(home), { T3CODE_HOME: NodePath.join(home, ".evie") }),
      );
      assert.isNull(
        migrateFirstLaunch(defaultInput(home), { EVIE_HOME: NodePath.join(home, ".evie") }),
      );
      assert.isNull(migrateFirstLaunch({ ...defaultInput(home), isDevelopment: true }, {}));
      assert.isNull(migrateFirstLaunch({ ...defaultInput(home), isPackaged: false }, {}));
      assert.isNull(
        migrateFirstLaunch(
          { ...defaultInput(home), baseDir: NodePath.join(home, "custom-home") },
          {},
        ),
      );
      assert.isFalse(NodeFS.existsSync(NodePath.join(home, ".evie")));
    } finally {
      liveWriter.close();
    }

    // No ~/.t3/userdata/statev2.sqlite on a fresh machine.
    const freshHome = makeTempHome();
    assert.isUndefined(firstLaunchAction(defaultInput(freshHome), {}));
    assert.isNull(migrateFirstLaunch(defaultInput(freshHome), {}));
    assert.isFalse(NodeFS.existsSync(NodePath.join(freshHome, ".evie")));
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
            assert.equal(
              (migrateErr as { code?: string }).code,
              "EVIE_STARTUP_BLOCKED",
              testCase.label,
            );
            assert.deepStrictEqual(hashTree(t3Root), beforeHashes, testCase.label);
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
              quit: () => {},
            },
          });

          // Source settings untouched.
          assert.equal(
            NodeFS.readFileSync(NodePath.join(userdata, "settings.json"), "utf8"),
            sourceSettings,
          );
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
          assert.equal(
            evieSettings.projectSettingsOverrides["proj-enabled"]?.responseStreamingMode,
            "token",
          );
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
                const release = guardMigrationQuit(
                  fakeApp as unknown as Parameters<typeof guardMigrationQuit>[0],
                );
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

const testHost: EvieMigrationDialogHost = {
  whenReady: async () => {},
  getPreferredSystemLanguages: () => ["en"],
  runMigration: async (input, env) => migrateFirstLaunch(input, env),
  showProgressWindow: () => ({ close: async () => {} }),
  showMessageBox: async () => ({ response: 0, checkboxChecked: false }),
  quit: () => {},
};

it.effect.each(["zh", "en"])(
  "leaves an existing Evie home untouched and explains manual import only once (%s)",
  (lang) =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const input = defaultInput(home);
      const { liveWriter } = createWalSourceHome(home);
      using _writer = liveWriter;
      NodeFS.mkdirSync(input.baseDir);
      NodeFS.writeFileSync(NodePath.join(input.baseDir, "local"), "local-only");
      const stale = stagePrefix + NodeCrypto.randomUUID();
      NodeFS.mkdirSync(NodePath.join(home, stale));
      NodeFS.writeFileSync(
        NodePath.join(home, stale, stageOwner),
        stale.slice(stagePrefix.length) + "/2000000000",
      );
      const before = hashTree(input.baseDir);
      const messages: string[] = [];
      const host = {
        ...testHost,
        getPreferredSystemLanguages: () => [lang],
        runMigration: async () => {
          throw new Error("unexpected migration");
        },
        showMessageBox: async (
          options: Parameters<EvieMigrationDialogHost["showMessageBox"]>[0],
        ) => {
          messages.push(options.message);
          return { response: 2, checkboxChecked: false };
        },
      };
      yield* importBeforeDesktopStartup(input, { env: {}, host });
      yield* importBeforeDesktopStartup(input, { env: {}, host });
      assert.lengthOf(messages, 1);
      assert.include(messages[0]!, lang === "zh" ? "把 ~/.evie 改名" : "rename ~/.evie");
      assert.isNull(migrateFirstLaunch(input, {}));
      assert.deepEqual(hashTree(input.baseDir), before);
      assert.isTrue(NodeFS.existsSync(NodePath.join(home, stale, stageOwner)));
      NodeFS.renameSync(input.baseDir, NodePath.join(home, "user-backup"));
      assert.isNotNull(migrateFirstLaunch(input, {}));
    }),
);

it.each(["empty", "file", "dangling link"])("skips an existing %s destination", (kind) => {
  const home = makeTempHome();
  const input = defaultInput(home);
  const { liveWriter } = createWalSourceHome(home);
  using _writer = liveWriter;
  if (kind === "empty") NodeFS.mkdirSync(input.baseDir);
  if (kind === "file") NodeFS.writeFileSync(input.baseDir, "keep");
  if (kind === "dangling link") NodeFS.symlinkSync(NodePath.join(home, "missing"), input.baseDir);
  const before = hashTree(home);
  assert.isNull(migrateFirstLaunch(input, {}));
  assert.deepEqual(hashTree(home), before);
});

it.effect.each(["lock", "pid"])(
  "requires T3 to exit and retries in place after the official %s clears",
  (kind) =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const input = defaultInput(home);
      const { userdata, t3Root, liveWriter } = createWalSourceHome(home);
      using _writer = liveWriter;
      using owner = new NodeSqlite.DatabaseSync(NodePath.join(userdata, "server-owner.sqlite"));
      const runtime = NodePath.join(userdata, "server-runtime.json");
      if (kind === "lock") owner.exec("BEGIN EXCLUSIVE");
      else NodeFS.writeFileSync(runtime, JSON.stringify({ pid: process.pid }));
      const before = hashTree(t3Root);
      const messages: string[] = [];
      yield* importBeforeDesktopStartup(input, {
        env: {},
        host: {
          ...testHost,
          showMessageBox: async (options) => {
            messages.push(options.message);
            if (messages.length === 1) {
              assert.deepEqual(options.buttons, ["Retry", "Skip import", "Quit"]);
              assert.equal(options.message, "Quit T3 Code, then click Retry.");
              assert.deepEqual(hashTree(t3Root), before);
              assert.deepEqual(NodeFS.readdirSync(home), [".t3"]);
              if (kind === "lock") owner.exec("ROLLBACK");
              else NodeFS.unlinkSync(runtime);
            } else assert.equal(options.type, "info");
            return { response: 0, checkboxChecked: false };
          },
        },
      });
      assert.lengthOf(messages, 2);
      assert.isTrue(NodeFS.existsSync(input.baseDir));
    }),
);

it.effect.each([1, 2])("honors skip and quit when T3 is running (choice %i)", (response) =>
  Effect.gen(function* () {
    const home = makeTempHome();
    const { userdata, liveWriter } = createWalSourceHome(home);
    using _writer = liveWriter;
    NodeFS.writeFileSync(
      NodePath.join(userdata, "server-runtime.json"),
      JSON.stringify({ pid: process.pid }),
    );
    let quit = false;
    const exit = yield* Effect.exit(
      importBeforeDesktopStartup(defaultInput(home), {
        env: {},
        host: {
          ...testHost,
          quit: () => {
            quit = true;
          },
          showMessageBox: async (options) => {
            assert.deepEqual(options.buttons, ["Retry", "Skip import", "Quit"]);
            return { response, checkboxChecked: false };
          },
        },
      }),
    );
    assert.equal(quit, response === 2);
    assert.equal(Exit.hasInterrupts(exit), quit);
    assert.deepEqual(NodeFS.readdirSync(home), [".t3"]);
  }),
);

it.effect("probes a WAL-mode ownership file without changing its WAL or shared memory", () =>
  Effect.gen(function* () {
    const home = makeTempHome();
    const { userdata, t3Root, liveWriter } = createWalSourceHome(home);
    using _writer = liveWriter;
    const input = { ...defaultInput(home), platform: yield* HostProcess.Platform };
    const lock = NodePath.join(userdata, "server-owner.sqlite");
    {
      using owner = new NodeSqlite.DatabaseSync(lock);
      owner.exec("PRAGMA journal_mode=WAL; CREATE TABLE live(x); BEGIN EXCLUSIVE");
      const before = hashTree(t3Root);
      assert.throws(() => migrateFirstLaunch(input, {}), "T3 Code is running");
      assert.deepEqual(hashTree(t3Root), before);
    }
    assert.isNotNull(migrateFirstLaunch(input, {}));
  }),
);

it("removes only its failed stage and can retry from the same home", () => {
  const home = makeTempHome();
  const input = defaultInput(home);
  const { userdata, liveWriter } = createWalSourceHome(home);
  using _writer = liveWriter;
  const settings = NodePath.join(userdata, "settings.json");
  NodeFS.writeFileSync(settings, "invalid json");
  assert.throws(() => migrateFirstLaunch(input, {}));
  assert.deepEqual(NodeFS.readdirSync(home), [".t3"]);
  NodeFS.writeFileSync(settings, "{}");
  assert.isNotNull(migrateFirstLaunch(input, {}));
  assert.deepEqual(NodeFS.readdirSync(home).sort(), [".evie", ".t3"]);
});

it("cleans owned residual staging and preserves unmarked, mismatched and symlinked entries", () => {
  const home = makeTempHome();
  const { liveWriter } = createWalSourceHome(home);
  using _writer = liveWriter;
  const stages = [];
  for (const kind of ["owned", "active", "unmarked", "mismatch", "symlink", "marker symlink"]) {
    const uuid = NodeCrypto.randomUUID();
    const stage = NodePath.join(home, stagePrefix + uuid);
    const target = kind === "symlink" ? NodePath.join(home, "unrelated") : stage;
    NodeFS.mkdirSync(target);
    if (kind === "symlink") NodeFS.symlinkSync(target, stage);
    if (kind === "marker symlink") {
      const markerTarget = NodePath.join(home, "my-file");
      NodeFS.writeFileSync(markerTarget, uuid);
      NodeFS.symlinkSync(markerTarget, NodePath.join(stage, stageOwner));
    } else if (kind !== "unmarked")
      NodeFS.writeFileSync(
        NodePath.join(target, stageOwner),
        kind === "mismatch"
          ? "different"
          : `${uuid}/${kind === "active" ? process.pid : 2000000000}`,
      );
    NodeFS.writeFileSync(NodePath.join(target, "data"), kind);
    stages.push({ kind, stage });
  }
  assert.isNotNull(migrateFirstLaunch(defaultInput(home), {}));
  for (const { kind, stage } of stages) {
    if (kind === "owned") assert.isFalse(NodeFS.existsSync(stage));
    else assert.equal(NodeFS.readFileSync(NodePath.join(stage, "data"), "utf8"), kind);
  }
});

it("strips credential fields, provider authentication and official paths from active and backup settings", () => {
  const home = makeTempHome();
  const { userdata, t3Root, liveWriter } = createWalSourceHome(home);
  using _writer = liveWriter;
  const alias = NodePath.join(home, "alias");
  NodeFS.symlinkSync(t3Root, alias);
  const neighbor = NodePath.join(home, ".t3-other", "projects");
  NodeFS.symlinkSync(home, NodePath.join(t3Root, "outward-link"));
  const cfg = {
    apiKey: "unsafe",
    refresh_token: "unsafe",
    privateKey: "unsafe",
    authMethod: "unsafe",
    managementKey: "unsafe",
    serverPassword: "unsafe",
    shadowHomePath: NodePath.join(alias, "not-created"),
    model: "ok",
  };
  const safeEnv = { name: "REGION", value: "local", sensitive: false };
  const input = {
    providerInstances: {
      work: {
        driver: "codex",
        config: cfg,
        environment: [
          { name: "API_KEY", value: "unsafe" },
          { name: "CUSTOM", value: "unsafe", sensitive: true },
          safeEnv,
        ],
      },
    },
    cloudSpeechCredentials: { openai: "unsafe" },
    secretProviders: {},
    nested: { tokens: { git: "unsafe" } },
    paths: [
      NodeFS.realpathSync(t3Root),
      userdata,
      "~/.t3/data",
      NodePath.join(t3Root, "outward-link"),
      neighbor,
      NodePath.join(alias, "x"),
    ],
    maxTokens: 256,
    inputCostPerMillionTokens: 1,
  };
  NodeFS.writeFileSync(NodePath.join(userdata, "settings.json"), JSON.stringify(input));
  const result = migrateFirstLaunch(defaultInput(home), {});
  assert.isNotNull(result);
  for (const dir of [result.databaseBackup, NodePath.join(home, ".evie", "userdata")]) {
    assert.deepEqual(JSON.parse(NodeFS.readFileSync(NodePath.join(dir, "settings.json"), "utf8")), {
      providerInstances: {
        work: { driver: "codex", config: { model: "ok" }, environment: [safeEnv] },
      },
      nested: {},
      paths: [neighbor],
      maxTokens: 256,
      inputCostPerMillionTokens: 1,
    });
  }
});

it("preserves an empty Evie directory created at publication", () => {
  const home = makeTempHome();
  const stage = NodePath.join(home, stagePrefix + NodeCrypto.randomUUID());
  const destination = NodePath.join(home, ".evie");
  NodeFS.mkdirSync(stage);
  NodeFS.writeFileSync(NodePath.join(stage, "data"), "stage");
  NodeFS.mkdirSync(destination);
  const inode = NodeFS.statSync(destination).ino;
  assert.isFalse(publishStage(stage, destination, HostProcess.Platform.defaultValue()));
  assert.equal(NodeFS.statSync(destination).ino, inode);
  assert.deepEqual(NodeFS.readdirSync(destination), []);
  assert.equal(NodeFS.readFileSync(NodePath.join(stage, "data"), "utf8"), "stage");
});
