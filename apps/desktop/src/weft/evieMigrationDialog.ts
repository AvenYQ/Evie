// oxlint-disable effecttsgo/node-builtin-import -- Launches the migration worker and checks its bundled path before desktop layers start.
import { assertSafeEviePaths } from "./evieImportPaths.ts";
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";
import * as Effect from "effect/Effect";
import {
  app,
  BrowserWindow,
  dialog,
  type MessageBoxOptions,
  type MessageBoxReturnValue,
} from "electron";
import {
  firstLaunchAction,
  markImportNotice,
  type EvieMigrationInput,
  type EvieMigrationResult,
} from "./evieFirstLaunchMigration.ts";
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
  readonly quit: () => void;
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
  void win.loadURL(
    `data:text/html;charset=utf-8,${encodeURIComponent(buildProgressHtml(input.zh))}`,
  );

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
  const {
    homeDirectory,
    baseDir,
    stateDir,
    appDataDirectory,
    platform,
    isDevelopment,
    isPackaged,
  } = input;
  return new Promise<EvieMigrationResult | null>((resolve, reject) => {
    const worker = new NodeWorkerThreads.Worker(workerPath, {
      // DesktopEnvironment also contains functions, which cannot cross a worker boundary.
      workerData: {
        input: {
          homeDirectory,
          baseDir,
          stateDir,
          appDataDirectory,
          platform,
          isDevelopment,
          isPackaged,
        },
        env: { EVIE_HOME: env.EVIE_HOME, T3CODE_HOME: env.T3CODE_HOME },
      },
    });
    worker.once("message", (message: EvieMigrationWorkerMessage) => {
      if (message.ok) {
        resolve(message.result);
      } else {
        reject(Object.assign(new Error(message.error.message), message.error));
      }
    });
    worker.once("error", reject);
    worker.once("exit", (code) => {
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

export const importBeforeDesktopStartup = Effect.fn(function* (
  input: EvieMigrationInput,
  options?: {
    readonly env?: NodeJS.ProcessEnv;
    readonly host?: EvieMigrationDialogHost;
  },
) {
  const host = options?.host ?? defaultHost;
  const env = options?.env ?? process.env;

  const action = firstLaunchAction(input, env);
  if (!action) return;

  const quit = yield* Effect.promise(async () => {
    await host.whenReady();
    const zh = host.getPreferredSystemLanguages()[0]?.startsWith("zh") ?? false;
    const instructions = zh
      ? "如需从 T3 Code 导入，请退出 Evie 并把 ~/.evie 改名后重启。"
      : "To import from T3 Code, quit Evie, rename ~/.evie, then restart Evie.";
    if (action === "notice") {
      await host.showMessageBox({ type: "info", title: "Evie", message: instructions });
      markImportNotice(input.homeDirectory);
      return false;
    }
    for (;;) {
      const progress = (host.showProgressWindow ?? createProgressWindow)({ zh });
      let migrationResult: EvieMigrationResult | null;
      try {
        try {
          migrationResult = await (host.runMigration ?? runMigrationInWorker)(input, env);
        } finally {
          await progress.close();
        }
      } catch (cause) {
        const code = (cause as { code?: string } | null)?.code;
        const error = cause instanceof Error ? cause.message : String(cause);
        if (code === "EVIE_STARTUP_BLOCKED") {
          await host.showMessageBox({
            type: "error",
            title: "Evie",
            message: error,
            buttons: [zh ? "退出" : "Quit"],
          });
          return true;
        }
        const { response } = await host.showMessageBox({
          type: "warning",
          title: "Evie",
          message:
            code === "T3_RUNNING"
              ? zh
                ? "请先退出 T3 Code，再点重试。"
                : "Quit T3 Code, then click Retry."
              : zh
                ? "导入 T3 历史失败。"
                : "Could not import your T3 history.",
          detail: code === "T3_RUNNING" ? instructions : error,
          buttons: zh ? ["重试", "跳过导入", "退出"] : ["Retry", "Skip import", "Quit"],
          defaultId: 0,
          cancelId: 2,
        });
        if (response === 0) continue;
        return response !== 1;
      }
      if (!migrationResult) return false;
      const detailLines = zh
        ? [
            "导入的项目已关闭自动拉取。",
            "如果曾使用 Codex（ChatGPT 登录）、Antigravity 或 Cursor 的应用内登录，请在 Evie 重新登录；其他提供商及设置中保存的应用内凭据（如 API Key、代码托管/工单令牌）也需重新配置。",
            "请将手机和其他电脑与 Evie 重新配对，并重新添加已保存的远程连接。",
            `原始数据备份已保存至：${migrationResult.databaseBackup}`,
          ]
        : [
            "Automatic pull is disabled for imported projects.",
            "If you used in-app sign-in for Codex (ChatGPT), Antigravity, or Cursor, sign in again in Evie. Reconfigure other in-app provider or settings credentials (such as API keys and source-control/issue-tracker tokens) as needed.",
            "Pair your phone and other computers with Evie again, and add your saved remote connections again.",
            `Original backup saved to: ${migrationResult.databaseBackup}`,
          ];
      await host
        .showMessageBox({
          type: "info",
          title: "Evie",
          message: zh ? "已导入 T3 历史。" : "Your T3 history has been imported.",
          detail: detailLines.join("\n"),
        })
        .catch(() => undefined);
      return false;
    }
  });

  if (quit) {
    host.quit();
    return yield* Effect.interrupt;
  }
});
