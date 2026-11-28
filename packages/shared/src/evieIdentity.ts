/**
 * Evie product identity (single source of truth).
 *
 * Adapted from Up.computer (`upcomputerIdentity.ts`, MIT License, krl-gr/upcomputer).
 * Keeping these values in one module prevents silent regressions back to upstream
 * T3 Code paths, bundle identifiers, or URL schemes when merging upstream nightlies.
 */

/** User-visible product name. Window titles append a stage label when no thread is open. */
export const EVIE_PRODUCT_NAME = "Evie";

/** macOS bundle id, Windows AppUserModelID, and electron-builder `appId`. */
export const EVIE_APP_ID = "app.evie.desktop";
export const EVIE_DEVELOPMENT_APP_ID = "app.evie.desktop.dev";

/** Linux WM_CLASS and `.desktop` entry filenames. */
export const EVIE_LINUX_DESKTOP_WM_CLASS = "app.evie.desktop";
export const EVIE_LINUX_DESKTOP_ENTRY_NAME = "app.evie.desktop.desktop";
export const EVIE_DEVELOPMENT_LINUX_DESKTOP_ENTRY_NAME = "app.evie.desktop.dev.desktop";

/** Electron profile folders under the OS app-data directory. */
export const EVIE_USER_DATA_DIR_NAME = "Evie";
export const EVIE_DEVELOPMENT_USER_DATA_DIR_NAME = "Evie (Dev)";

/** Custom URL schemes registered by the desktop app. */
export const EVIE_PROTOCOL_SCHEME = "evie";
export const EVIE_DEVELOPMENT_PROTOCOL_SCHEME = "evie-dev";

/**
 * Origin scheme of the desktop window itself (`t3code://app`). T3 Connect's sign-in service
 * (clerk.t3.codes) only accepts requests from T3 Code's window origin and refuses `evie://app`
 * with origin_invalid, so the window keeps it. Links Evie hands to the OS use EVIE_PROTOCOL_SCHEME.
 */
export const EVIE_WINDOW_ORIGIN_SCHEME = "t3code";
export const EVIE_DEVELOPMENT_WINDOW_ORIGIN_SCHEME = "t3code-dev";

/** Packaged executable, staged package name, and electron-updater cache prefix. */
export const EVIE_EXECUTABLE_NAME = "evie";

/** Desktop CLI shim and PATH command name (`~/.evie/bin/evie` -> `~/.local/bin/evie`). */
export const EVIE_CLI_COMMAND = "evie";

/** Base data directory under the user's home; worktrees use the same directory name locally. */
export const EVIE_HOME_DIRECTORY_NAME = ".evie";
/** Upstream T3 Code home directory name, kept for dual-guard protection and legacy worktree detection. */
export const EVIE_LEGACY_T3_HOME_DIRECTORY_NAME = ".t3";

/** Directory under OS app-data for orphaned backend crash recovery records. */
export const EVIE_BACKEND_RECOVERY_DIR_NAME = "evie-backend-recovery";

/** Subdirectory under temp/XDG cache for V8 compile cache (`<cacheRoot>/evie/compile-cache`). */
export const EVIE_COMPILE_CACHE_DIR_NAME = "evie";

/** Background boot service identifiers (systemd unit, launchd label, Windows task dir). */
export const EVIE_BOOT_SERVICE_NAME = "evie";
export const EVIE_BOOT_SERVICE_LAUNCHD_LABEL = "app.evie.desktop.service";

/** GitHub repository whose releases carry the desktop update feed. */
export const EVIE_UPDATE_REPOSITORY = "AvenYQ/Evie";
export const EVIE_RELEASES_URL = `https://github.com/${EVIE_UPDATE_REPOSITORY}/releases/latest`;

/** Consumed by the first local backend to start the newly imported state. */
export const EVIE_FIRST_RECOVERY_MARKER = ".evie-first-recovery";
