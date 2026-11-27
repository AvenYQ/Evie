// @effect-diagnostics nodeBuiltinImport:off -- Launches the migration worker and checks its bundled path before desktop layers start.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";
import * as Effect from "effect/Effect";
import {
  app,
  BrowserWindow,
  dialog,
  shell,
  type MessageBoxOptions,
  type MessageBoxReturnValue,
} from "electron";
import {
  appendMigrationLog,
  assertSafeEviePaths,
  migrateFirstLaunch,
  migrationLogDir,
  migrationLogPath,
  needsFirstLaunchMigration,
  writeMigrationSkippedMarker,
  type EvieMigrationInput,
  type EvieMigrationResult,
} from "./evieFirstLaunchMigration.ts";
import { recoverMigration } from "./evieMigrationTransaction.ts";
import type { EvieMigrationWorkerMessage } from "./evieFirstLaunchMigrationWorker.ts";

export interface EvieMigrationProgressWindow {
  readonly close: () => Promise<void>;
}

export interface EvieMigrationDialogHost {
  readonly whenReady: () => Promise<void>;
  readonly getPreferredSystemLanguages: () => ReadonlyArray<string>;
  readonly showMessageBox: (options: MessageBoxOptions) => Promise<MessageBoxReturnValue>;
  readonly showProgressWindow?: (input: { readonly zh: boolean }) => EvieMigrationProgressWindow;
  readonly runMigration?: (
    input: EvieMigrationInput,
    env: NodeJS.ProcessEnv,
  ) => Promise<EvieMigrationResult | null>;
  readonly openPath?: (targetPath: string) => Promise<string>;
  readonly relaunch: () => void;
  readonly quit: () => void;
}

export interface EvieMigrationErrorInfo {
  readonly message: string;
  readonly stack?: string;
  readonly code?: string;
  readonly errcode?: number;
}

function normalizeError(cause: unknown): EvieMigrationErrorInfo {
  if (cause instanceof Error) {
    const fields = cause as { code?: unknown; errcode?: unknown };
    const code = typeof fields.code === "string" ? fields.code : undefined;
    const errcode = typeof fields.errcode === "number" ? fields.errcode : undefined;
    return {
      message: cause.message,
      ...(cause.stack !== undefined ? { stack: cause.stack } : {}),
      ...(code !== undefined ? { code } : {}),
      ...(errcode !== undefined ? { errcode } : {}),
    };
  }
  return { message: String(cause) };
}

export function formatMigrationError(
  error: EvieMigrationErrorInfo,
  logPath: string,
  zh: boolean,
): string {
  const text = `${error.code ?? ""} ${error.message}`;
  let guidance: string;
  if (
    error.code === "ENOSPC" ||
    error.code === "SQLITE_FULL" ||
    error.errcode === 13 ||
    /ENOSPC|no space left on device|database or disk is full/i.test(text)
  ) {
    guidance = zh
      ? "磁盘空间不足，无法复制 T3 Code 数据。请清理出足够空间（建议为原数据库两倍以上）后点击“重试”。"
      : "Not enough disk space to copy your T3 Code data. Free up disk space (at least twice the database size) and click Retry.";
  } else if (
    error.code === "SQLITE_BUSY" ||
    error.code === "SQLITE_LOCKED" ||
    error.code === "EBUSY" ||
    error.errcode === 5 ||
    error.errcode === 6 ||
    /T3 Code 正在写入|T3 is writing|database is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(text)
  ) {
    guidance = zh
      ? "T3 Code 正在写入数据库，暂时无法创建一致快照。请先退出 T3 Code，再点击“重试”。"
      : "T3 Code is currently writing to its database. Quit T3 Code first, then click Retry.";
  } else if (
    error.code === "SQLITE_CORRUPT" ||
    error.code === "SQLITE_NOTADB" ||
    error.errcode === 11 ||
    error.errcode === 26 ||
    /SQLITE_CORRUPT|SQLITE_NOTADB|quick_check|malformed|not a database|corrupt/i.test(text)
  ) {
    guidance = zh
      ? "T3 Code 数据库似乎已损坏，无法直接导入。请先打开 T3 Code 检查数据，或点击“跳过导入，以空白 Evie 启动”。"
      : "The T3 Code database appears damaged and cannot be imported. Check it in T3 Code, or skip import to start with a blank Evie.";
  } else if (
    error.code === "EACCES" ||
    error.code === "EPERM" ||
    error.code === "SQLITE_PERM" ||
    error.code === "SQLITE_READONLY" ||
    /EACCES|EPERM|permission denied/i.test(text)
  ) {
    guidance = zh
      ? "没有权限读取 ~/.t3 或写入 ~/.evie。请检查目录权限后点击“重试”。"
      : "Permission denied while reading ~/.t3 or writing ~/.evie. Check folder permissions and click Retry.";
  } else {
    guidance = zh
      ? "导入过程中发生意外错误。请先退出 T3 Code 后点击“重试”，或跳过导入以空白 Evie 启动。"
      : "An unexpected error occurred during import. Quit T3 Code and click Retry, or skip import to start with a blank Evie.";
  }
  return zh ? `${guidance}\n详情见 ${logPath}` : `${guidance}\nDetails: ${logPath}`;
}

function buildProgressHtml(zh: boolean): string {
  const title = zh
    ? "正在导入 T3 Code 的历史记录，请勿退出…"
    : "Importing your T3 Code history, please do not quit…";
  const subtitle = zh
    ? "首次启动需要复制历史对话与配置，可能需要 5～30 秒。"
    : "First launch copies your history and settings. This may take 5–30 seconds.";
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  :root { color-scheme: light dark; }
  body {
    margin: 0;
    height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    background: #ffffff;
    color: #18181b;
    user-select: none;
    -webkit-app-region: drag;
  }
  @media (prefers-color-scheme: dark) {
    body { background: #18181b; color: #f4f4f5; }
    .sub { color: #a1a1aa; }
    .spinner { border-color: rgba(255,255,255,0.18); border-top-color: #f4f4f5; }
  }
  .wrap { display: flex; align-items: center; gap: 16px; padding: 20px 24px; }
  .spinner {
    width: 24px; height: 24px; flex: 0 0 24px;
    border: 2.5px solid rgba(0,0,0,0.14);
    border-top-color: #18181b;
    border-radius: 50%;
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  .title { font-size: 14px; font-weight: 600; line-height: 1.4; }
  .sub { font-size: 12px; color: #52525b; margin-top: 4px; line-height: 1.4; }
</style>
</head>
<body>
  <div class="wrap">
    <div class="spinner" aria-hidden="true"></div>
    <div>
      <div class="title">${title}</div>
      <div class="sub">${subtitle}</div>
    </div>
  </div>
</body>
</html>`;
}

export function guardMigrationQuit(host: Pick<typeof app, "on" | "removeListener">) {
  const hold = (event: { preventDefault: () => void }) => event.preventDefault();
  host.on("before-quit", hold);
  return () => host.removeListener("before-quit", hold);
}

function createProgressWindow(input: { readonly zh: boolean }): EvieMigrationProgressWindow {
  let allowClose = false;
  // DesktopLifecycle has not registered its window-all-closed handler yet; hold a temporary
  // listener so closing this progress window before the main window opens never quits Electron.
  const preventDefaultQuit = () => {};
  app.on("window-all-closed", preventDefaultQuit);
  const releaseQuitGuard = guardMigrationQuit(app);

  const win = new BrowserWindow({
    width: 440,
    height: 132,
    resizable: false,
    minimizable: true,
    maximizable: false,
    closable: false,
    fullscreenable: false,
    center: true,
    show: false,
    autoHideMenuBar: true,
    title: "Evie",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.on("close", (event) => {
    if (!allowClose) event.preventDefault();
  });
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) win.show();
  });
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildProgressHtml(input.zh))}`);

  return {
    close: () =>
      new Promise<void>((resolve) => {
        const releaseGuard = () => {
          setImmediate(() => {
            releaseQuitGuard();
            app.removeListener("window-all-closed", preventDefaultQuit);
            resolve();
          });
        };
        if (win.isDestroyed()) {
          releaseGuard();
          return;
        }
        allowClose = true;
        win.setClosable(true);
        win.once("closed", releaseGuard);
        win.close();
      }),
  };
}

function runMigrationInWorker(
  input: EvieMigrationInput,
  env: NodeJS.ProcessEnv,
): Promise<EvieMigrationResult | null> {
  const workerPath = NodePath.join(__dirname, "weft", "evieFirstLaunchMigrationWorker.cjs");
  if (!NodeFS.existsSync(workerPath)) {
    return new Promise<EvieMigrationResult | null>((resolve, reject) => {
      setImmediate(() => {
        try {
          resolve(migrateFirstLaunch(input, env));
        } catch (error) {
          reject(error);
        }
      });
    });
  }
  return new Promise<EvieMigrationResult | null>((resolve, reject) => {
    let settled = false;
    const worker = new NodeWorkerThreads.Worker(workerPath, {
      workerData: { input, env },
    });
    worker.once("message", (message: EvieMigrationWorkerMessage) => {
      if (settled) return;
      settled = true;
      if (message.ok) {
        resolve(message.result);
      } else {
        const error = new Error(message.error.message);
        if (message.error.stack) error.stack = message.error.stack;
        if (message.error.code) (error as { code?: string }).code = message.error.code;
        if (message.error.errcode !== undefined) {
          (error as { errcode?: number }).errcode = message.error.errcode;
        }
        reject(error);
      }
    });
    worker.once("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    worker.once("exit", (code) => {
      if (settled) return;
      settled = true;
      reject(new Error(`Migration worker exited unexpectedly with code ${code}`));
    });
  });
}

const defaultHost: EvieMigrationDialogHost = {
  whenReady: () => app.whenReady(),
  getPreferredSystemLanguages: () => app.getPreferredSystemLanguages(),
  showMessageBox: (options) => dialog.showMessageBox(options),
  showProgressWindow: createProgressWindow,
  runMigration: runMigrationInWorker,
  openPath: (targetPath) => shell.openPath(targetPath),
  relaunch: () => app.relaunch(),
  quit: () => app.quit(),
};

export function showStartupBlockedDialog(message: string) {
  dialog?.showErrorBox("Evie", message);
}

// Synchronous success path: Clerk must still register its protocol before Electron ready.
export const protectEvieStartup = Effect.fn(function* (
  input: EvieMigrationInput,
  preflight: (input: EvieMigrationInput) => void = assertSafeEviePaths,
  stop?: (message: string) => void | Effect.Effect<void>,
) {
  const blocked = yield* Effect.try({
    try: () => {
      preflight(input);
      return undefined;
    },
    catch: (error) => (error instanceof Error ? error.message : String(error)),
  }).pipe(Effect.catch((message) => Effect.succeed(message)));
  if (blocked !== undefined) {
    if (stop) {
      const result = stop(blocked);
      if (Effect.isEffect(result)) yield* result;
    } else {
      showStartupBlockedDialog(blocked);
      app?.quit();
    }
    return yield* Effect.interrupt;
  }
});

export function recoverBeforeClerk(
  input: EvieMigrationInput,
  env: NodeJS.ProcessEnv = process.env,
) {
  if (!needsFirstLaunchMigration(input, env)) return;
  const warning = recoverMigration(input.baseDir);
  if (warning) appendMigrationLog(input.baseDir, [`WARN: ${warning}`]);
}

export const importBeforeDesktopStartup = Effect.fn(function* (
  input: EvieMigrationInput,
  options?: {
    readonly env?: NodeJS.ProcessEnv;
    readonly host?: EvieMigrationDialogHost;
  },
) {
  const host = options?.host ?? defaultHost;
  const env = options?.env ?? process.env;

  // Fast path: when no migration is needed, do not wait for app.whenReady() or create any window.
  if (!needsFirstLaunchMigration(input, env)) return;

  const outcome = yield* Effect.promise(async () => {
    await host.whenReady();
    const zh = host.getPreferredSystemLanguages()[0]?.startsWith("zh") ?? false;
    const progress = (host.showProgressWindow ?? createProgressWindow)({ zh });
    const run = host.runMigration ?? runMigrationInWorker;
    let migrationResult: EvieMigrationResult | null = null;
    let migrationError: EvieMigrationErrorInfo | undefined;
    try {
      migrationResult = await run(input, env);
    } catch (cause) {
      migrationError = normalizeError(cause);
    } finally {
      await progress.close().catch(() => undefined);
    }

    if (migrationError !== undefined) {
      if (migrationError.code === "EVIE_STARTUP_BLOCKED") {
        await host.showMessageBox({ type: "error", title: "Evie", message: migrationError.message, buttons: [zh ? "退出" : "Quit"] });
        host.quit();
        return "interrupted" as const;
      }
      const logPath = migrationLogPath(input.baseDir);
      const logDir = migrationLogDir(input.baseDir);
      appendMigrationLog(input.baseDir, [
        `ERROR: First-launch T3 Code migration failed: ${migrationError.message}`,
        ...(migrationError.code ? [`ERROR: code=${migrationError.code}`] : []),
        ...(migrationError.stack ? [`STACK:\n${migrationError.stack}`] : []),
      ]);
      const detail = formatMigrationError(migrationError, logPath, zh) + (zh
        ? "\n之后手动重新导入时，现有 Evie 数据会备份到 backups/pre-import-*。如果跳过标记写入失败，下次启动还会再次尝试导入。"
        : "\nA later manual import backs up existing Evie data to backups/pre-import-*. If the skip marker cannot be saved, Evie will retry at next launch.");
      const buttons = zh
        ? ["重试", "跳过导入，以空白 Evie 启动", "打开日志所在文件夹", "退出"]
        : ["Retry", "Skip import and start blank Evie", "Open logs folder", "Quit"];

      // Allow opening the logs folder without losing the Retry / Skip / Quit choices.
      for (let openCount = 0; openCount < 20; openCount++) {
        const { response } = await host.showMessageBox({
          type: "error",
          title: "Evie",
          message: zh ? "导入 T3 历史失败。" : "Could not import your T3 history.",
          detail,
          buttons,
          defaultId: 0,
          cancelId: 3,
        });
        if (response === 2) {
          try {
            NodeFS.mkdirSync(logDir, { recursive: true, mode: 0o700 });
          } catch {
            // Fall back to baseDir below when disk is full or logDir cannot be created.
          }
          const openTarget = NodeFS.existsSync(logDir) ? logDir : input.baseDir;
          await (host.openPath ?? ((target) => shell.openPath(target)))(openTarget).catch(
            () => "",
          );
          continue;
        }
        if (response === 1) {
          try {
            writeMigrationSkippedMarker(input.baseDir, migrationError.message);
          } catch {
            // Even if disk is full and marker cannot be written, still let the user proceed.
          }
          return "skipped" as const;
        }
        if (response === 0) host.relaunch();
        host.quit();
        return "interrupted" as const;
      }
      host.quit();
      return "interrupted" as const;
    }

    if (migrationResult !== null) {
      const detailLines = zh
        ? [
            "导入的项目已关闭自动拉取。",
            "如果曾使用 Codex（ChatGPT 登录）、Antigravity 或 Cursor 的应用内登录，请在 Evie 重新登录；其他提供商及设置中保存的应用内凭据（如 API Key、代码托管/工单令牌）也需重新配置。",
            "请将手机和其他电脑与 Evie 重新配对，并重新添加已保存的远程连接。",
            `原始数据备份已保存至：${migrationResult.databaseBackup}`,
            ...(migrationResult.preImportBackup
              ? [`原有 Evie 数据已保留至：${migrationResult.preImportBackup}`]
              : []),
          ]
        : [
            "Automatic pull is disabled for imported projects.",
            "If you used in-app sign-in for Codex (ChatGPT), Antigravity, or Cursor, sign in again in Evie. Reconfigure other in-app provider or settings credentials (such as API keys and source-control/issue-tracker tokens) as needed.",
            "Pair your phone and other computers with Evie again, and add your saved remote connections again.",
            `Original backup saved to: ${migrationResult.databaseBackup}`,
            ...(migrationResult.preImportBackup
              ? [`Previous Evie data preserved at: ${migrationResult.preImportBackup}`]
              : []),
          ];
      if (migrationResult.missingAttachments.length > 0) {
        const preview = migrationResult.missingAttachments.slice(0, 10);
        const overflow = migrationResult.missingAttachments.length - preview.length;
        detailLines.push(
          zh ? "以下附件缺失（完整清单已记录到迁移日志）：" : "Missing attachments (full list recorded in the import log):",
          ...preview,
          ...(overflow > 0
            ? [zh ? `… 及另外 ${overflow} 个（见 ${migrationLogPath(input.baseDir)}）` : `… and ${overflow} more (see ${migrationLogPath(input.baseDir)})`]
            : []),
        );
      }
      await host
        .showMessageBox({
          type: "info",
          title: "Evie",
          message: zh ? "已导入 T3 历史。" : "Your T3 history has been imported.",
          detail: detailLines.join("\n"),
        })
        .catch(() => undefined);
    }
    return "completed" as const;
  });

  if (outcome === "interrupted") {
    return yield* Effect.interrupt;
  }
});
