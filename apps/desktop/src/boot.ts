// oxlint-disable effecttsgo/node-builtin-import -- This guard must run before Node creates its compile cache.
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { EVIE_HOME_DIRECTORY_NAME } from "@t3tools/shared/evieIdentity";
import { assertSafeEviePaths, desktopAppDataDirectory } from "./weft/evieImportPaths.ts";

function boot() {
  const home = NodeOS.homedir();
  const env = process.env;
  try {
    assertSafeEviePaths({
      homeDirectory: home,
      baseDir:
        (env.EVIE_HOME ?? env.T3CODE_HOME)?.trim() || NodePath.join(home, EVIE_HOME_DIRECTORY_NAME),
      appDataDirectory: desktopAppDataDirectory(
        home,
        // oxlint-disable-next-line t3code/no-global-process-runtime -- Runs before the Effect runtime and compile cache.
        NodeOS.platform(),
        env.APPDATA,
        env.XDG_CONFIG_HOME,
      ),
      isDevelopment: Boolean(env.VITE_DEV_SERVER_URL?.trim()),
    });
  } catch (cause) {
    const { app, dialog } = require("electron") as typeof import("electron");
    dialog.showErrorBox("Evie", cause instanceof Error ? cause.message : String(cause));
    app.exit(1);
    return;
  }
  require("./compileCache.cjs");
  require("./main.cjs");
}
boot();
