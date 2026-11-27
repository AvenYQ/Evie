import * as Effect from "effect/Effect";
import { app, dialog, type MessageBoxOptions, type MessageBoxReturnValue } from "electron";
import { migrateFirstLaunch, type EvieMigrationInput } from "./evieFirstLaunchMigration.ts";

export interface EvieMigrationDialogHost {
  readonly whenReady: () => Promise<void>;
  readonly getPreferredSystemLanguages: () => ReadonlyArray<string>;
  readonly showMessageBox: (options: MessageBoxOptions) => Promise<MessageBoxReturnValue>;
  readonly relaunch: () => void;
  readonly quit: () => void;
}

const defaultHost: EvieMigrationDialogHost = {
  whenReady: () => app.whenReady(),
  getPreferredSystemLanguages: () => app.getPreferredSystemLanguages(),
  showMessageBox: (options) => dialog.showMessageBox(options),
  relaunch: () => app.relaunch(),
  quit: () => app.quit(),
};

export const importBeforeDesktopStartup = Effect.fn(function* (
  input: EvieMigrationInput,
  options?: {
    readonly env?: NodeJS.ProcessEnv;
    readonly host?: EvieMigrationDialogHost;
  },
) {
  const host = options?.host ?? defaultHost;
  const env = options?.env ?? process.env;
  const result = yield* Effect.result(
    Effect.try({
      try: () => migrateFirstLaunch(input, env),
      catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
    }),
  );
  if (result._tag === "Failure") {
    const detail = result.failure;
    yield* Effect.promise(async () => {
      await host.whenReady();
      const zh = host.getPreferredSystemLanguages()[0]?.startsWith("zh") ?? false;
      const { response } = await host.showMessageBox({
        type: "error",
        title: "Evie",
        message: zh ? "导入 T3 历史失败。" : "Could not import your T3 history.",
        detail,
        buttons: zh ? ["重试", "退出"] : ["Retry", "Quit"],
        cancelId: 1,
      });
      if (response === 0) host.relaunch();
      host.quit();
    });
    return yield* Effect.interrupt;
  }
  if (result.success) {
    // Register now; yielding to Electron here would break Clerk's pre-ready scheme registration.
    void host
      .whenReady()
      .then(() => {
        const zh = host.getPreferredSystemLanguages()[0]?.startsWith("zh") ?? false;
        return host.showMessageBox({
          type: "info",
          title: "Evie",
          message: zh ? "已导入 T3 历史。" : "Your T3 history has been imported.",
          detail: zh
            ? "请将手机和其他电脑与 Evie 重新配对，并重新添加已保存的远程连接。"
            : "Pair your phone and other computers with Evie again, and add your saved remote connections again.",
        });
      })
      .catch(() => undefined);
  }
});
