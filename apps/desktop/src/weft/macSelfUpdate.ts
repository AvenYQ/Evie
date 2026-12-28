// oxlint-disable effecttsgo/node-builtin-import -- Weft-only installer: runs a detached shell after the app quits, outside any Effect fiber.
// oxlint-disable effecttsgo/global-date -- The backup name only needs wall time.
// Weft: Evie is signed ad hoc and Squirrel.Mac only installs Developer ID builds, so on macOS
// Evie installs its own updates. electron-updater still checks the feed; this module emits the
// download-progress / update-downloaded events it would, so the update state machine is unchanged.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import type * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as Electron from "electron";
import { EVIE_HOME_DIRECTORY_NAME } from "@t3tools/shared/evieIdentity";
import { CancellationToken, type Provider, type UpdateInfo } from "electron-updater";
import type { ElectronHttpExecutor } from "electron-updater/out/electronHttpExecutor.js";

import { downloadMacZipFast, persistDeltaBase, type FastFetchFn } from "./macFastDownload.ts";

declare const __WEFT_APP_NAME__: string | undefined;

const run = NodeUtil.promisify(NodeChildProcess.execFile);

export const isWeftMacSelfUpdate =
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Fixed at load, outside the Effect runtime.
  process.platform === "darwin" &&
  typeof __WEFT_APP_NAME__ !== "undefined" &&
  __WEFT_APP_NAME__.length > 0;

/** The bundle the running app started from: …/Evie.app/Contents/MacOS/Evie → …/Evie.app. */
export function bundleOf(execPath: string): string | undefined {
  const at = execPath.lastIndexOf(".app/Contents/MacOS/");
  return at < 0 ? undefined : execPath.slice(0, at + 4);
}

const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

export const EVIE_LOCAL_SIGNING_IDENTITY = "Evie Local Signing";
const EVIE_LOCAL_SIGNING_SUBDIR = "signing";
const EVIE_LOCAL_SIGNING_KEYCHAIN = "codesign.keychain-db";
const EVIE_LOCAL_SIGNING_PASS_FILE = "keychain-pass";
const EVIE_LOCAL_SIGNING_IDENTITY_FILE = "identity";

export function swapScript(input: {
  readonly pid: number;
  readonly from: string;
  readonly to: string;
  readonly target?: string;
  readonly log: string;
  readonly reopen: boolean;
  readonly signingDir?: string;
  readonly signingIdentity?: string;
}): string {
  const { pid, from, to, log, reopen } = input;
  const dest = input.target ?? to;
  const signingDirExpr =
    input.signingDir !== undefined
      ? quote(input.signingDir)
      : `"\${HOME}/${EVIE_HOME_DIRECTORY_NAME}/${EVIE_LOCAL_SIGNING_SUBDIR}"`;
  const explicitIdentity = input.signingIdentity;
  const fallbackIdentity = explicitIdentity ?? EVIE_LOCAL_SIGNING_IDENTITY;
  const identityLookupBlock =
    explicitIdentity !== undefined
      ? `sign_hash="$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | sign_pick "$sign_name" exact)"
if [ -z "$sign_hash" ] && [ -f "$sign_kc" ]; then
  sign_hash="$(/usr/bin/security find-identity -v -p codesigning "$sign_kc" 2>/dev/null | sign_pick "$sign_name" exact)"
  if [ -n "$sign_hash" ]; then sign_kc_arg="$sign_kc"; fi
fi`
      : `sign_pin=""
if [ -f "$sign_id_file" ]; then
  sign_pin="$(/usr/bin/awk 'NF { gsub(/^[[:space:]]+|[[:space:]]+$/, ""); print; exit }' "$sign_id_file" 2>/dev/null)"
fi
if [ -n "$sign_pin" ]; then
  sign_hash="$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | sign_pick "$sign_pin" exact)"
  if [ -z "$sign_hash" ] && [ -f "$sign_kc" ]; then
    sign_hash="$(/usr/bin/security find-identity -v -p codesigning "$sign_kc" 2>/dev/null | sign_pick "$sign_pin" exact)"
    if [ -n "$sign_hash" ]; then sign_kc_arg="$sign_kc"; fi
  fi
fi
if [ -z "$sign_hash" ]; then
  sign_hash="$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | sign_pick "Developer ID Application:" prefix)"
fi
if [ -z "$sign_hash" ]; then
  sign_hash="$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | sign_pick "Apple Development:" prefix)"
fi
if [ -z "$sign_hash" ] && [ -f "$sign_kc" ]; then
  sign_hash="$(/usr/bin/security find-identity -v -p codesigning "$sign_kc" 2>/dev/null | sign_pick "$sign_name" exact)"
  if [ -n "$sign_hash" ]; then sign_kc_arg="$sign_kc"; fi
fi
if [ -z "$sign_hash" ]; then
  sign_hash="$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | sign_pick "$sign_name" exact)"
fi`;
  return `#!/bin/sh
exec >>${quote(log)} 2>&1
echo "$(date) swap: waiting for ${pid}"
i=0
while kill -0 ${pid} 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt 3000 ]; then echo "$(date) swap: the app did not quit, nothing changed"; exit 0; fi
  sleep 0.2
done
/usr/bin/xattr -cr ${quote(from)} 2>/dev/null || /usr/bin/xattr -dr com.apple.quarantine ${quote(from)} 2>/dev/null
sign_dir=${signingDirExpr}
sign_kc="$sign_dir/${EVIE_LOCAL_SIGNING_KEYCHAIN}"
sign_pass="$sign_dir/${EVIE_LOCAL_SIGNING_PASS_FILE}"
sign_id_file="$sign_dir/${EVIE_LOCAL_SIGNING_IDENTITY_FILE}"
sign_name=${quote(fallbackIdentity)}
sign_hash=""
sign_kc_arg=""
if [ -f "$sign_kc" ] && [ -f "$sign_pass" ]; then
  /usr/bin/security unlock-keychain -p "$(cat "$sign_pass")" "$sign_kc" >/dev/null 2>&1
fi
sign_pick() {
  /usr/bin/awk -v target="$1" -v mode="$2" '
    $2 ~ /^[0-9A-Fa-f]{40}$/ {
      if (mode == "exact" && (toupper($2) == toupper(target) || index($0, "\\"" target "\\""))) { print $2; exit }
      if (mode == "prefix" && index($0, "\\"" target)) { print $2; exit }
    }
  '
}
${identityLookupBlock}
if [ -n "$sign_hash" ]; then
  if [ -n "$sign_kc_arg" ]; then
    /usr/bin/codesign --force --deep --sign "$sign_hash" --keychain "$sign_kc_arg" ${quote(from)}
  else
    /usr/bin/codesign --force --deep --sign "$sign_hash" ${quote(from)}
  fi
  if [ $? -eq 0 ]; then
    echo "$(date) swap: signed with local identity $sign_hash"
  else
    echo "$(date) swap: local signing failed, restoring ad-hoc signature"
    /usr/bin/codesign --force --deep --sign - ${quote(from)} 2>/dev/null
  fi
fi
old=${quote(`${to}.old-${Date.now()}`)}
if mv ${quote(to)} "$old"; then
  if mv ${quote(from)} ${quote(dest)}; then
    icon_changed=0
    if ! /usr/bin/cmp -s "$old/Contents/Resources/Assets.car" ${quote(`${dest}/Contents/Resources/Assets.car`)} 2>/dev/null \
      || ! /usr/bin/cmp -s "$old/Contents/Resources/icon.icns" ${quote(`${dest}/Contents/Resources/icon.icns`)} 2>/dev/null; then
      icon_changed=1
    fi
    rm -rf "$old"
    /usr/bin/xattr -dr com.apple.quarantine ${quote(dest)} 2>/dev/null
    /usr/bin/touch ${quote(dest)} ${quote(`${dest}/Contents/Info.plist`)} ${quote(`${dest}/Contents/Resources`)} 2>/dev/null
    /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f ${quote(dest)} 2>/dev/null
    if [ "$icon_changed" = "1" ]; then
      /usr/bin/killall Dock 2>/dev/null || true
    fi
    echo "$(date) swap: done"
  else
    mv "$old" ${quote(to)}
    echo "$(date) swap: failed, the old version stays"
  fi
fi
${reopen ? `/usr/bin/open ${quote(dest)} || echo "$(date) swap: could not open the app"` : ""}
`;
}

interface ResolvedFile {
  readonly url: URL;
  readonly info: { readonly url: string; readonly sha512?: string; readonly size?: number };
}

interface UpdaterInternals {
  readonly updateInfoAndProvider: {
    readonly info: UpdateInfo;
    readonly provider: Provider<UpdateInfo>;
  } | null;
  readonly httpExecutor: ElectronHttpExecutor;
  readonly computeRequestHeaders: (provider: Provider<UpdateInfo>) => NodeHttp.OutgoingHttpHeaders;
  emit: (event: string, ...args: ReadonlyArray<unknown>) => boolean;
}

/** The release zip for this Mac's architecture, as the checked feed lists it. */
export function pickMacZip(
  files: ReadonlyArray<ResolvedFile>,
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Default for the running app; tests pass one.
  arch: string = process.arch,
): ResolvedFile | undefined {
  const zips = files.filter((file) => file.url.pathname.endsWith(".zip"));
  return zips.find((file) => NodePath.basename(file.url.pathname).includes(arch)) ?? zips[0];
}

let prepared: { readonly version: string; readonly app: string; readonly work: string } | null =
  null;

/**
 * `ditto` just wrote this tree and Spotlight/lsregister are still touching it, so Node's recursive
 * rm can lose that race with ENOTEMPTY and abort the whole download. Fall back to /bin/rm -rf.
 */
async function removeDirectory(path: string): Promise<void> {
  try {
    await NodeFSP.rm(path, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    await run("/bin/rm", ["-rf", path]).catch(() => undefined);
  }
}

let downloading: Promise<void> | null = null;

/** Downloads, verifies and unpacks the update the last check found; emits updater events. */
export function downloadMacUpdate(updater: unknown): Promise<void> {
  return (downloading ??= prepareMacUpdate(updater).finally(() => {
    downloading = null;
  }));
}

async function prepareMacUpdate(updater: unknown): Promise<void> {
  const internals = updater as UpdaterInternals;
  const found = internals.updateInfoAndProvider;
  if (found === null) throw new Error("no update has been found yet");
  const { info, provider } = found;
  const file = pickMacZip(provider.resolveFiles(info));
  if (file === undefined) throw new Error("the release has no macOS zip");
  const bundle = bundleOf(process.execPath);
  if (bundle === undefined || bundle.includes("/AppTranslocation/")) {
    throw new Error("Evie is not running from an installed app bundle");
  }
  await NodeFSP.access(NodePath.dirname(bundle), NodeFSP.constants.W_OK);

  const sha512 = file.info.sha512;
  if (!sha512) throw new Error("the release has no macOS zip checksum");

  prepared = null;
  const cache = NodePath.join(Electron.app.getPath("userData"), "evie-update");
  const key = NodeCrypto.createHash("sha256")
    .update(info.version)
    .update("\0")
    .update(sha512)
    .digest("hex");
  const work = NodePath.join(cache, key);
  await NodeFSP.mkdir(work, { recursive: true, mode: 0o700 });
  for (const entry of await NodeFSP.readdir(cache, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== key && /^[a-f0-9]{64}$/u.test(entry.name)) {
      await removeDirectory(NodePath.join(cache, entry.name));
    }
  }

  const zip = NodePath.join(work, "update.zip");
  const unpacked = NodePath.join(work, "unpacked");
  const baseDir = NodePath.join(Electron.app.getPath("userData"), "evie-update-base");
  await removeDirectory(unpacked);
  let downloadedBlockmapBytes: Buffer | null = null;
  try {
    const requestHeaders = internals.computeRequestHeaders(provider);
    let electronNet: { readonly fetch?: FastFetchFn } | undefined;
    try {
      electronNet = (Electron as unknown as { readonly net?: { readonly fetch?: FastFetchFn } })
        .net;
    } catch {
      electronNet = undefined;
    }

    let fastSucceeded = false;
    if (electronNet && typeof electronNet.fetch === "function") {
      try {
        const fastResult = await downloadMacZipFast({
          url: file.url,
          destPath: zip,
          baseDir,
          sha512,
          knownSize: file.info.size,
          headers: requestHeaders,
          fetchFn: (targetUrl, init) => electronNet.fetch!(targetUrl, init),
          onProgress: (progress) => internals.emit("download-progress", progress),
        });
        if (fastResult !== null) {
          fastSucceeded = true;
          downloadedBlockmapBytes = fastResult.blockmapBytes;
        }
      } catch {
        // Any delta/parallel hiccup falls back seamlessly to electron-updater's resilient downloader.
      }
    }

    if (!fastSucceeded) {
      const options: Parameters<ElectronHttpExecutor["download"]>[2] & { resumeExisting: true } = {
        headers: requestHeaders,
        cancellationToken: new CancellationToken(),
        sha512,
        resumeExisting: true,
        onProgress: (progress) => internals.emit("download-progress", progress),
      };
      await internals.httpExecutor.download(file.url, zip, options);
    }

    await NodeFSP.mkdir(unpacked);
    await run("/usr/bin/ditto", ["-x", "-k", zip, unpacked]);
    const entries = await NodeFSP.readdir(unpacked);
    const sameName = entries.find((entry) => entry === NodePath.basename(bundle));
    const appName = sameName ?? entries.find((entry) => entry.endsWith(".app"));
    if (appName === undefined) {
      throw new Error("the update archive does not contain an app bundle");
    }
    const app = NodePath.join(unpacked, appName);
    const plist = await NodeFSP.readFile(NodePath.join(app, "Contents", "Info.plist"), "utf8");
    const shown = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]*)<\/string>/u.exec(
      plist,
    )?.[1];
    if (shown !== info.version) {
      throw new Error(`the download is version ${shown ?? "unknown"}, not ${info.version}`);
    }
    if (downloadedBlockmapBytes !== null) {
      await persistDeltaBase({
        baseDir,
        zipPath: zip,
        blockmapBytes: downloadedBlockmapBytes,
        version: info.version,
        sha512,
      }).catch(() => NodeFSP.rm(zip, { force: true }));
    } else {
      await NodeFSP.rm(zip, { force: true });
    }
    prepared = { version: info.version, app, work };
  } catch (error) {
    await removeDirectory(unpacked);
    throw error;
  }
  internals.emit("update-downloaded", info);
}

/** Starts the swap that waits for this process to exit, then quits through `quit`. */
export async function installMacUpdate(reopen: boolean, quit: () => void): Promise<void> {
  if (prepared === null) throw new Error("no downloaded update to install");
  const bundle = bundleOf(process.execPath);
  if (bundle === undefined) throw new Error("Evie is not running from an app bundle");
  const target = NodePath.join(NodePath.dirname(bundle), NodePath.basename(prepared.app));
  const script = NodePath.join(prepared.work, "swap.sh");
  await NodeFSP.writeFile(
    script,
    swapScript({
      pid: process.pid,
      from: prepared.app,
      to: bundle,
      target,
      log: NodePath.join(prepared.work, "swap.log"),
      reopen,
      signingDir: NodePath.join(
        Electron.app.getPath("home"),
        EVIE_HOME_DIRECTORY_NAME,
        EVIE_LOCAL_SIGNING_SUBDIR,
      ),
    }),
    { mode: 0o755 },
  );
  const child = NodeChildProcess.spawn("/bin/sh", [script], { detached: true, stdio: "ignore" });
  child.unref();
  quit();
}
