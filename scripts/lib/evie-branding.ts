// oxlint-disable effecttsgo/node-builtin-import -- Read-only file scan that CI and weft/sync.sh run, not app code.
// Evie 身份的唯一信源是 packages/shared/src/evieIdentity.ts；上游 nightly 无冲突合并会把它悄悄改回官方。
// 两层扫：高危文件必须含 Evie 常量；自有目录不许出现官方字面量。允许名单与已知缺口紧跟着各自的数据表。
// 身份与分叉边界由本文件与 scripts/lib/evie-governance.ts 联合执守，不通过时的修法直接打印在报错里。
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface EvieIdentityProblem {
  /** Repo-relative POSIX path. */
  readonly path: string;
  readonly line?: number;
  /** `identity-file` 或 `OFFICIAL_IDENTITY_PATTERNS` 的 id，方便测试和排查定位规则。 */
  readonly rule: string;
  /** 为什么这是退回官方身份。 */
  readonly why: string;
  /** 改成什么，指名 evieIdentity 里的常量。 */
  readonly fix: string;
}

export interface EvieIdentityReport {
  /** 会让守卫失败的问题。 */
  readonly problems: ReadonlyArray<EvieIdentityProblem>;
  /** 已知缺口：真实存在但本批没改，只汇报。 */
  readonly gaps: ReadonlyArray<EvieIdentityProblem>;
}

interface EvieIdentityFile {
  readonly path: string;
  /** 必须出现的文本，通常是 evieIdentity 的常量名。 */
  readonly requires?: ReadonlyArray<string>;
  /** 合并后必须消失的官方文本。 */
  readonly forbids?: ReadonlyArray<string>;
  readonly fix: string;
}

interface OfficialIdentityPattern {
  readonly id: string;
  readonly pattern: RegExp;
  readonly why: string;
  readonly fix: string;
}

interface IdentityExemption {
  /** 命中的文件路径。 */
  readonly path: RegExp;
  /** 只在该规则命中时豁免（`OFFICIAL_IDENTITY_PATTERNS` 的 id）；省略则对所有规则生效。 */
  readonly rule?: string;
  /** 只在行内命中它时豁免；省略则整个文件豁免。 */
  readonly pattern?: RegExp;
  /** 为什么这里保留官方值是对的。必填：允许名单要能被审阅。 */
  readonly reason: string;
}

interface KnownIdentityGap {
  readonly path: RegExp;
  readonly pattern: RegExp;
  /** 为什么还没改，以及不改会怎样。 */
  readonly why: string;
  readonly fix: string;
}

const EVIE_IDENTITY_MODULE = "packages/shared/src/evieIdentity.ts";

const identityFix = (requirement: string): string =>
  `改成 ${requirement}（${EVIE_IDENTITY_MODULE} 是唯一信源）`;

/**
 * 高危身份点。上游 nightly 合并成「无冲突」时，正是这些文件会被整份取回
 * 官方版本，而编译、打包、启动都不会报错。
 */
export const EVIE_IDENTITY_FILES: ReadonlyArray<EvieIdentityFile> = [
  {
    path: EVIE_IDENTITY_MODULE,
    requires: [
      'EVIE_PRODUCT_NAME = "Evie"',
      'EVIE_APP_ID = "app.evie.desktop"',
      'EVIE_DEVELOPMENT_APP_ID = "app.evie.desktop.dev"',
      'EVIE_USER_DATA_DIR_NAME = "Evie"',
      'EVIE_DEVELOPMENT_USER_DATA_DIR_NAME = "Evie (Dev)"',
      'EVIE_PROTOCOL_SCHEME = "evie"',
      'EVIE_DEVELOPMENT_PROTOCOL_SCHEME = "evie-dev"',
      // T3 Connect sign-in (clerk.t3.codes) refuses any window origin but t3code://app.
      'EVIE_WINDOW_ORIGIN_SCHEME = "t3code"',
      'EVIE_HOME_DIRECTORY_NAME = ".evie"',
      'EVIE_CLI_COMMAND = "evie"',
      'EVIE_EXECUTABLE_NAME = "evie"',
      'EVIE_BOOT_SERVICE_LAUNCHD_LABEL = "app.evie.desktop.service"',
      'EVIE_UPDATE_REPOSITORY = "AvenYQ/Evie"',
    ],
    forbids: [
      'EVIE_PRODUCT_NAME = "T3 Code"',
      'EVIE_APP_ID = "com.t3tools.t3code"',
      'EVIE_USER_DATA_DIR_NAME = "t3code-v2"',
      'EVIE_PROTOCOL_SCHEME = "t3code"',
      'EVIE_HOME_DIRECTORY_NAME = ".t3"',
      'EVIE_CLI_COMMAND = "t3"',
      'EVIE_UPDATE_REPOSITORY = "pingdotgg/t3code"',
    ],
    fix: "恢复 Evie 的身份值（appId、userData、scheme、home、CLI 名、更新源）。窗口来源 EVIE_WINDOW_ORIGIN_SCHEME 必须是 t3code，否则 T3 Connect 登录服务以 origin_invalid 拒绝，设备互联失效",
  },
  {
    path: "apps/desktop/src/main.ts",
    requires: ["./weft/evieStartupEnvEffect.ts"],
    fix: "保留 EVIE_* 环境别名的入口（必须是第一个 import，否则主进程读到的是官方变量名）",
  },
  {
    path: "apps/desktop/src/app/DesktopStatePaths.ts",
    requires: ["EVIE_HOME_DIRECTORY_NAME"],
    forbids: ['".t3"'],
    fix: identityFix("EVIE_HOME_DIRECTORY_NAME"),
  },
  {
    path: "apps/desktop/src/app/DesktopUserData.ts",
    requires: ["EVIE_USER_DATA_DIR_NAME", "EVIE_DEVELOPMENT_USER_DATA_DIR_NAME"],
    forbids: ['"t3code-v2"', '"t3code-dev"', '"T3 Code (Alpha)"'],
    fix: identityFix("EVIE_USER_DATA_DIR_NAME / EVIE_DEVELOPMENT_USER_DATA_DIR_NAME"),
  },
  {
    path: "apps/desktop/src/app/DesktopLegacyLocalStorage.ts",
    requires: ["const V1_PROFILE_NAMES: readonly string[] = [];"],
    forbids: ['"t3code-v2"', '".t3"'],
    fix: "保持 V1_PROFILE_NAMES 为空：Evie 用独立 profile，不导入官方 T3 Code 的 V1 Chromium 配置",
  },
  {
    path: "apps/desktop/src/electron/ElectronProtocol.ts",
    requires: ["EVIE_PROTOCOL_SCHEME", "EVIE_DEVELOPMENT_PROTOCOL_SCHEME"],
    forbids: ['"t3code"', '"t3code-dev"'],
    fix: identityFix("EVIE_PROTOCOL_SCHEME / EVIE_DEVELOPMENT_PROTOCOL_SCHEME"),
  },
  {
    path: "apps/desktop/src/app/DesktopEnvironment.ts",
    requires: ["EVIE_APP_ID", "EVIE_PRODUCT_NAME"],
    forbids: ["com.t3tools"],
    fix: identityFix("EVIE_APP_ID / EVIE_DEVELOPMENT_APP_ID 与 EVIE_PRODUCT_NAME"),
  },
  {
    path: "apps/desktop/src/app/DesktopEarlyElectronStartup.ts",
    requires: ["EVIE_LINUX_DESKTOP_ENTRY_NAME"],
    forbids: ["com.t3tools"],
    fix: identityFix("EVIE_LINUX_DESKTOP_ENTRY_NAME / EVIE_DEVELOPMENT_LINUX_DESKTOP_ENTRY_NAME"),
  },
  {
    path: "apps/desktop/src/app/DesktopCliShim.ts",
    requires: ["EVIE_CLI_COMMAND", "EVIE_PRODUCT_NAME"],
    forbids: ['"bin", "t3"'],
    fix: identityFix("EVIE_CLI_COMMAND（写到 ~/.evie/bin/evie，不抢官方 ~/.t3/bin/t3）"),
  },
  {
    path: "apps/desktop/src/app/DesktopCliCommand.ts",
    requires: ["EVIE_CLI_COMMAND"],
    forbids: ['"bin", "t3"'],
    fix: identityFix("EVIE_CLI_COMMAND"),
  },
  {
    path: "apps/desktop/src/backend/DesktopBackendRecoveryDirectory.ts",
    requires: ["EVIE_BACKEND_RECOVERY_DIR_NAME"],
    forbids: ['"t3code-backend-recovery"'],
    fix: identityFix("EVIE_BACKEND_RECOVERY_DIR_NAME"),
  },
  {
    path: "apps/desktop/src/compileCache.ts",
    requires: ["EVIE_COMPILE_CACHE_DIR_NAME"],
    fix: identityFix("EVIE_COMPILE_CACHE_DIR_NAME"),
  },
  {
    path: "apps/server/src/bin.ts",
    requires: ["applyEvieEnvAliases"],
    fix: identityFix("applyEvieEnvAliases（server 启动前把官方 T3CODE_* 别名接过来）"),
  },
  {
    path: "apps/server/src/cliCompileCache.ts",
    requires: ["EVIE_COMPILE_CACHE_DIR_NAME"],
    fix: identityFix("EVIE_COMPILE_CACHE_DIR_NAME"),
  },
  {
    path: "apps/server/src/httpCors.ts",
    requires: ["EVIE_WINDOW_ORIGIN_SCHEME", "EVIE_DEVELOPMENT_WINDOW_ORIGIN_SCHEME"],
    forbids: ['"t3code://app"', '"t3code-dev://app"'],
    fix: identityFix(
      "EVIE_WINDOW_ORIGIN_SCHEME / EVIE_DEVELOPMENT_WINDOW_ORIGIN_SCHEME（窗口的来源；否则窗口请求本地后端被 CORS 拒）",
    ),
  },
  {
    path: "apps/server/src/os-jank.ts",
    requires: ["EVIE_HOME_DIRECTORY_NAME"],
    forbids: ['".t3"'],
    fix: identityFix("EVIE_HOME_DIRECTORY_NAME"),
  },
  {
    path: "apps/server/src/cli/browser.ts",
    requires: ["EVIE_HOME_DIRECTORY_NAME"],
    forbids: ['".t3"'],
    fix: identityFix("EVIE_HOME_DIRECTORY_NAME"),
  },
  {
    path: "apps/server/src/cloud/bootService.ts",
    requires: ["EVIE_BOOT_SERVICE_NAME", "EVIE_BOOT_SERVICE_LAUNCHD_LABEL"],
    forbids: ['"com.t3tools.t3code.service"'],
    fix: identityFix("EVIE_BOOT_SERVICE_NAME / EVIE_BOOT_SERVICE_LAUNCHD_LABEL"),
  },
  {
    path: "apps/server/src/serviceLauncher.ts",
    requires: ["EVIE_BOOT_SERVICE_NAME"],
    fix: identityFix("EVIE_BOOT_SERVICE_NAME"),
  },
  {
    path: "apps/server/src/project/AgentSessionScanner.ts",
    requires: ["EVIE_HOME_DIRECTORY_NAME", "EVIE_LEGACY_T3_HOME_DIRECTORY_NAME"],
    fix: identityFix(
      "EVIE_HOME_DIRECTORY_NAME + EVIE_LEGACY_T3_HOME_DIRECTORY_NAME（双份匹配，老 worktree 仍要认）",
    ),
  },
  {
    path: "apps/server/src/productName.ts",
    requires: ["EVIE_PRODUCT_NAME"],
    fix: identityFix("EVIE_PRODUCT_NAME"),
  },
  {
    path: "packages/shared/src/devHome.ts",
    requires: ["EVIE_HOME_DIRECTORY_NAME"],
    forbids: ['".t3"'],
    fix: identityFix("EVIE_HOME_DIRECTORY_NAME"),
  },
  {
    path: "packages/shared/src/codexAuthHandoff.ts",
    requires: ["EVIE_PROTOCOL_SCHEME"],
    forbids: ['"t3code:"'],
    fix: identityFix("EVIE_PROTOCOL_SCHEME / EVIE_DEVELOPMENT_PROTOCOL_SCHEME"),
  },
  {
    path: "packages/shared/src/providerAuthReturnUrl.ts",
    requires: ["EVIE_PROTOCOL_SCHEME"],
    forbids: ['"t3code:"'],
    fix: identityFix("EVIE_PROTOCOL_SCHEME（https://app.t3.codes 要留着，Evie 仍连官方 Connect）"),
  },
  {
    path: "packages/shared/src/promptLinks.ts",
    requires: ["/^evie(?:-[a-z]+)?:$/"],
    forbids: ["/^t3code(?:-[a-z]+)?:$/"],
    fix: identityFix("EVIE_PROTOCOL_SCHEME（正则与默认 scheme 都与之一致）"),
  },
  {
    path: "packages/shared/src/remote.ts",
    requires: ["/^(?:evie|t3code)(?:-[a-z]+)?:$/", "t3code://pair"],
    fix: "字面量要与 EVIE_PROTOCOL_SCHEME 一致（evie / evie-dev 都要收），并保留 t3code://pair 配对链接",
  },
  {
    path: "scripts/dev-runner.ts",
    requires: ["EVIE_HOME_DIRECTORY_NAME", "EVIE_LEGACY_T3_HOME_DIRECTORY_NAME"],
    forbids: ['"~/.t3"', '".t3"'],
    fix: identityFix(
      "EVIE_HOME_DIRECTORY_NAME / EVIE_LEGACY_T3_HOME_DIRECTORY_NAME（worktree home 与活库判定）",
    ),
  },
  {
    path: "scripts/build-desktop-artifact.ts",
    requires: ["DESKTOP_APP_ID = EVIE_APP_ID", "EVIE_EXECUTABLE_NAME", "EVIE_PROTOCOL_SCHEME"],
    forbids: ['DESKTOP_APP_ID = "com.t3tools.t3code"', 'schemes: ["t3code"'],
    fix: identityFix("EVIE_APP_ID / EVIE_EXECUTABLE_NAME / EVIE_PROTOCOL_SCHEME"),
  },
  {
    path: "apps/desktop/scripts/electron-launcher.mjs",
    requires: ['"app.evie.desktop"', '["evie"]', '"Evie'],
    forbids: ["com.t3tools", '["t3code"]'],
    fix: identityFix("EVIE_APP_ID / EVIE_PROTOCOL_SCHEME / EVIE_PRODUCT_NAME"),
  },
  {
    path: "apps/desktop/package.json",
    requires: ['"productName": "Evie"'],
    fix: identityFix("EVIE_PRODUCT_NAME"),
  },
  {
    path: "apps/web/src/branding.ts",
    requires: ["EVIE_PRODUCT_NAME", "EVIE_RELEASES_URL"],
    fix: identityFix("EVIE_PRODUCT_NAME / EVIE_RELEASES_URL"),
  },
  {
    path: "apps/web/src/components/desktopUpdate.logic.ts",
    requires: ["EVIE_UPDATE_REPOSITORY"],
    forbids: ["pingdotgg/t3code"],
    fix: identityFix("EVIE_UPDATE_REPOSITORY"),
  },
  {
    path: "weft/build.sh",
    requires: ['"app.evie.desktop"', "CFBundleURLTypes", 'grep -Fq "evie"'],
    fix: identityFix("EVIE_APP_ID / EVIE_PROTOCOL_SCHEME（打包后必须校验 appId 与 evie://）"),
  },
  {
    path: "vite.config.ts",
    requires: ['"**/.evie/**"'],
    fix: "保留 .evie 在测试扫描排除里（Evie 的 worktree home 目录）",
  },
  {
    path: ".gitignore",
    requires: [".t3", ".evie"],
    fix: "同时忽略 .t3 与 .evie（两种 worktree home 都不进版本库）",
  },
];

/**
 * 通用扫描：只放高信号量、不会误伤上游协议字面量的 5 条。命中后要么改，
 * 要么进 `IDENTITY_EXEMPTIONS` 并写清理由。
 */
export const OFFICIAL_IDENTITY_PATTERNS: ReadonlyArray<OfficialIdentityPattern> = [
  {
    id: "official-home",
    // 路径里嵌着的 `.t3`（"~/.t3"、"/.t3/userdata"、`${home}/.t3`）都要算，而属性访问（`data?.t3`）、
    // 扩展名（`.t3.json`）和带尾巴的名字（`.t3code-*`/`.t3-ghostty-*`）不算。
    pattern: /(?<![?.\w-])\.t3(?![?.\w-])/,
    why: '本地 home 目录写死成官方的 ".t3"，与官方 T3 Code 共用一个库（双开会互相踢、续跑、覆盖）',
    fix: "改用 EVIE_HOME_DIRECTORY_NAME",
  },
  {
    id: "official-bundle-id",
    pattern: /com\.t3tools\.t3code/i,
    why: "包标识仍是官方的 com.t3tools.t3code，macOS 把 Evie 当成 T3 Code（共用 TCC 权限、Keychain、单实例锁）",
    fix: "改用 EVIE_APP_ID / EVIE_DEVELOPMENT_APP_ID",
  },
  {
    id: "official-scheme",
    pattern: /(^|[^.\w])t3code(-dev)?:\/\//,
    why: "URL scheme 指回官方的 t3code，LaunchServices 会把 Evie 的窗口请求路由给 T3 Code",
    fix: "改用 EVIE_PROTOCOL_SCHEME / EVIE_DEVELOPMENT_PROTOCOL_SCHEME（只有 t3code://pair 配对链接例外）",
  },
  {
    id: "official-user-data",
    pattern: /(["'`])(t3code-v2|t3code-backend-recovery|T3 Code \(Alpha\))\1/,
    why: "Electron userData / 崩溃恢复目录写回官方名字，单实例锁与 Chromium 存储和 T3 Code 撞车",
    fix: "改用 EVIE_USER_DATA_DIR_NAME / EVIE_DEVELOPMENT_USER_DATA_DIR_NAME / EVIE_BACKEND_RECOVERY_DIR_NAME",
  },
  {
    id: "official-data-home",
    pattern: /dataHome\w*\s*[^,\n]*,\s*["'`]t3code["'`]/i,
    why: 'XDG data home 下写死官方目录 "t3code"，Linux 上与 T3 Code 共用 ~/.local/share/t3code',
    fix: "改用 EVIE_EXECUTABLE_NAME（evie）作为目录名",
  },
];

/** 扫描范围：Evie 自己会改的目录。`apps/mobile`、`apps/marketing`、`infra/relay` 整块取上游，不在内。 */
export const IDENTITY_SCAN_ROOTS: ReadonlyArray<string> = [
  "apps/desktop/gnome-extension",
  "apps/desktop/src",
  "apps/server/src",
  "apps/web/src",
  "packages/shared/src",
  "scripts",
  "weft",
];

/** 允许名单：每条都要写清为什么保留官方值，审阅时能一眼判断。 */
export const IDENTITY_EXEMPTIONS: ReadonlyArray<IdentityExemption> = [
  {
    path: /^apps\/server\/src\/device\/(?:sshDeviceScript\.ts|sshDevice\.raw\.cjs)$/,
    rule: "official-home",
    pattern: /\.t3/,
    reason:
      "这段脚本在远端 SSH 主机上执行，远端装的是官方 t3 服务，必须用远端自己的 ~/.t3（见 batch1-map 部分 A.2 第 4 条）。",
  },
  {
    path: /^apps\/server\/src\/device\/SshDeviceHost\.ts$/,
    rule: "official-home",
    pattern: /HOME\/\.t3/,
    reason:
      "远端命令的 cwd 要落在官方 hub 的 ~/.t3/device/hosts 下，与远端那台机器上的官方服务保持一致。",
  },
  {
    path: /^apps\/desktop\/src\/backend\/DesktopBackendConfiguration\.ts$/,
    rule: "official-home",
    pattern: /~\/\.t3/,
    reason:
      "WSL 后端故意继续用官方 ~/.t3：主进程的 Evie home 是 Windows 路径，而 distro 里的 runtime 缓存本来就在 ~/.t3；登录 shell 里的 T3CODE_HOME 仍然优先。",
  },
  {
    path: /^apps\/desktop\/src\/wsl\/DesktopWslEnvironment\.ts$/,
    rule: "official-home",
    pattern: /\$HOME\/\.t3/,
    reason:
      "这段脚本在 WSL distro 里跑：没探到绝对 T3CODE_HOME 时 runtime 装到 distro 自己的 ~/.t3，和 DesktopBackendConfiguration 的 home 保持同一个。",
  },
  {
    path: /^apps\/desktop\/src\/wsl\/wslCliCommand\.ts$/,
    rule: "official-home",
    pattern: /\$HOME\/\.t3/,
    reason:
      "这段 WSL CLI 启动器脚本在 distro 里找 DesktopWslEnvironment 装下去的 wsl-runtime（默认 ~/.t3/wsl-runtime），必须与 DesktopWslEnvironment / DesktopBackendConfiguration 保持同一个 home。",
  },
  {
    path: /^packages\/ssh\/src\/tunnel\.ts$/,
    rule: "official-home",
    pattern: /\.t3/,
    reason:
      "远端 SSH 主机上的官方 t3 runtime 布局（~/.t3/runtime/versions），远端跑的是官方 CLI，必须用官方 home。",
  },
  {
    path: /^apps\/desktop\/src\/weft\/evieMigrationDialog\.ts$/,
    rule: "official-home",
    pattern: /~\/\.t3/,
    reason:
      "首启迁移弹窗的文案要写“读 ~/.t3、写 ~/.evie”：用户实际看到的就是官方 home，换成常量反而看不懂。",
  },
  {
    path: /^scripts\/scenarios\/.+\.e2e\.ts$/,
    rule: "official-home",
    pattern: /app\\\.t3\\\.codes/,
    reason:
      "上游 E2E 用例里的正则在匹配托管域名 https://app.t3.codes/，反斜杠转义后的 \\.t3\\. 并非本地 ~/.t3 home 目录。",
  },
  {
    path: /^scripts\/install\.sh$/,
    rule: "official-home",
    pattern: /\.t3/,
    reason:
      "上游 CLI 安装脚本（装的是官方 t3 命令，默认 ~/.t3），Evie 只发 macOS app，不发布也不运行这个脚本。",
  },
  {
    path: /^scripts\/mobile-showcase(?:-[\w.-]+)?\.ts$/,
    rule: "official-bundle-id",
    pattern: /com\.t3tools\.t3code/,
    reason:
      "mobile-showcase 直接构建并驱动上游 apps/mobile（包名写在上游 app.json 里），Evie 不改 mobile，截图只能连官方包。",
  },
  {
    path: /^packages\/shared\/src\/evieIdentity\.ts$/,
    pattern: /EVIE_LEGACY_T3_HOME_DIRECTORY_NAME/,
    reason: "官方 home 名在这里作为「兼容/保护」常量声明，字面量出现是对的，别处只许引用它。",
  },
  {
    path: /^scripts\/npm-launcher\/t3\.mjs$/,
    reason:
      "上游 npm CLI 启动器（npm 包名 t3），Evie 不发布 npm 包：发布只走 evie-release.yml 的 macOS zip 与 weft/build.sh。",
  },
  {
    path: /^packages\/shared\/src\/remote\.ts$/,
    pattern: /t3code:\/\/pair/,
    reason:
      "配对链接仍要输出 t3code://pair，官方 iOS App 只认这个 scheme；解析侧已用 EVIE_PROTOCOL_SCHEME。",
  },
  {
    path: /^scripts\/(?:e2e\.config\.ts|mobile-[\w.-]+(?:\/[\w.-]+)?|scenarios\/[\w.-]+)$/,
    rule: "official-bundle-id",
    pattern: /com\.t3tools\.t3code\.dev/,
    reason:
      "跑在上游 apps/mobile 的 dev client 上（包名写在上游 app 里），Evie 不修改 mobile，只能按官方包名连。",
  },
  {
    path: /^scripts\/(?:e2e\.config\.ts|mobile-[\w.-]+(?:\/[\w.-]+)?|scenarios\/[\w.-]+)$/,
    rule: "official-scheme",
    pattern: /t3code-dev:\/\//,
    reason:
      "同上：上游 dev client 只声明 t3code-dev scheme，场景里的 openLink 必须用它才能把链接交给那个 app。",
  },
  {
    path: /^scripts\/lib\/evie-branding\.ts$/,
    reason:
      "守卫自己的规则表：这里出现官方字面量是它的职责（要求/禁止清单），扫描自己只会自报家门。",
  },
  {
    path: /^apps\/web\/src\/components\/settings\/MobileAppSettingsRow\.tsx$/,
    reason:
      "这里链到官方手机 App 的 Google Play 页面，Evie 直接复用官方 mobile 端，包名必须留官方的。",
  },
];

/**
 * 已知缺口：第 1 批（T1）没覆盖的真实身份点，本分支不改业务代码，先记下来
 * 让守卫保持全绿又不失明。修掉一条就删一条。
 */
export const KNOWN_IDENTITY_GAPS: ReadonlyArray<KnownIdentityGap> = [
  {
    path: /^apps\/desktop\/gnome-extension\/captureService\.js$/,
    pattern: /com\.t3tools\.T3Code/,
    why: "GNOME 扩展 uuid 还是 T3 Code 的，Linux 上和官方扩展同 id 会互相顶替，抓屏按钮失灵",
    fix: "按 EVIE_APP_ID（app.evie.desktop）拼扩展 uuid；属 Linux 抓屏，后续批次补",
  },
  {
    path: /^apps\/desktop\/src\/snapShot\/KdeSnapShot\.ts$/,
    pattern: /com\.t3tools\.T3Code|["'`]t3code["'`]/,
    why: "KDE 抓屏的扩展 .desktop id 与 ~/.local/share/t3code 目录仍是官方值，在 KDE 上会和官方版混用扩展目录",
    fix: "改用 EVIE_APP_ID 与 EVIE_EXECUTABLE_NAME；属 Linux 抓屏，后续批次补",
  },
  {
    path: /^apps\/desktop\/src\/snapShot\/(?:GnomeCaptureSetup|HyprlandSnapShot)\.ts$/,
    pattern: /["'`]t3code["'`]/,
    why: "抓屏扩展与可执行文件仍放在 ~/.local/share/t3code 下，和官方版共用目录",
    fix: "改用 EVIE_EXECUTABLE_NAME 作为目录名；属 Linux 抓屏，后续批次补",
  },
  {
    path: /^scripts\/build-desktop-artifact\.ts$/,
    pattern: /com\.t3tools\.t3code\.metainfo\.xml/,
    why: "Linux 包把 metainfo 安装成 com.t3tools.t3code.metainfo.xml（apps/desktop/resources/linux 下的文件名与 <id> 也是官方的），Linux 会被当成 T3 Code",
    fix: "改用 EVIE_APP_ID；macOS 发布不受影响，可排在 Linux 打包修复",
  },
  {
    path: /^apps\/server\/src\/policy\/policyTemplates\.ts$/,
    pattern: /com\.t3tools\.t3code/,
    why: "MDM 策略的 PayloadType / PayloadIdentifier 还是官方域，托管策略下发到 Evie 上读不到",
    fix: "改用 EVIE_APP_ID 作域，并与 managedPolicyFile 一起改",
  },
  {
    path: /^packages\/shared\/src\/managedPolicyFile\.ts$/,
    pattern: /com\.t3tools\.t3code\.plist/,
    why: "macOS 托管偏好域仍读 /Library/Managed Preferences/com.t3tools.t3code.plist，appId 已变，Evie 读不到自己的策略",
    fix: "改用 EVIE_APP_ID 的 plist 名",
  },
];

const EXCLUDED_DIR_NAMES = new Set([
  ".evie",
  ".git",
  ".repos",
  ".t3",
  "__fixtures__",
  "dist",
  "dist-electron",
  "fixtures",
  "node_modules",
  "testing",
  "testkit",
]);

const SCANNED_EXTENSIONS = /\.(ts|tsx|mts|cts|mjs|cjs|js|jsx|sh)$/;
const TEST_FILE = /\.(test|spec|testkit|browser\.test)\.(ts|tsx|mts|cts|mjs|cjs|js|jsx)$/;
/** 注释描述上游代码，跟着上游原样留着，不算身份回退。 */
const COMMENT_LINE = /^\s*(\/\/|\*|\/\*)/;
// 只看行首的 `#`：行尾的 `#` 可能落在字符串里，放宽会把真路径一起漏掉。
const SHELL_COMMENT_LINE = /^\s*#/;
const SHELL_FILE = /\.(sh|bash)$/;

const isCommentLine = (path: string, line: string): boolean =>
  COMMENT_LINE.test(line) || (SHELL_FILE.test(path) && SHELL_COMMENT_LINE.test(line));

const toPosix = (value: string): string => value.split(NodePath.sep).join("/");

const listFiles = (repoRoot: string, root: string): ReadonlyArray<string> => {
  const absoluteRoot = NodePath.join(repoRoot, root);
  if (!NodeFS.existsSync(absoluteRoot)) return [];
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of NodeFS.readdirSync(directory, { withFileTypes: true })) {
      const absolute = NodePath.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!EXCLUDED_DIR_NAMES.has(entry.name)) walk(absolute);
        continue;
      }
      if (!SCANNED_EXTENSIONS.test(entry.name) || TEST_FILE.test(entry.name)) continue;
      found.push(toPosix(NodePath.relative(repoRoot, absolute)));
    }
  };
  walk(absoluteRoot);
  return found.sort();
};

const lineOf = (text: string, needle: string): number | undefined => {
  const index = text.indexOf(needle);
  return index < 0 ? undefined : text.slice(0, index).split("\n").length;
};

const checkIdentityFile = (
  repoRoot: string,
  entry: EvieIdentityFile,
): ReadonlyArray<EvieIdentityProblem> => {
  const absolute = NodePath.join(repoRoot, entry.path);
  if (!NodeFS.existsSync(absolute)) {
    return [
      {
        path: entry.path,
        rule: "identity-file",
        why: "身份文件不存在（被上游合并删掉或改名了）",
        fix: entry.fix,
      },
    ];
  }
  const text = NodeFS.readFileSync(absolute, "utf8");
  const problems: EvieIdentityProblem[] = [];
  for (const required of entry.requires ?? []) {
    if (text.includes(required)) continue;
    problems.push({
      path: entry.path,
      rule: "identity-file",
      why: `缺少 ${required}，多半是合并时整份取了上游版本`,
      fix: entry.fix,
    });
  }
  for (const forbidden of entry.forbids ?? []) {
    if (!text.includes(forbidden)) continue;
    const line = lineOf(text, forbidden);
    problems.push({
      path: entry.path,
      ...(line === undefined ? {} : { line }),
      rule: "identity-file",
      why: `仍有官方值 ${forbidden}`,
      fix: entry.fix,
    });
  }
  return problems;
};

const isExempt = (path: string, rule: string, line: string): boolean =>
  IDENTITY_EXEMPTIONS.some(
    (exemption) =>
      exemption.path.test(path) &&
      (exemption.rule === undefined || exemption.rule === rule) &&
      (exemption.pattern?.test(line) ?? true),
  );

const knownGap = (path: string, line: string): KnownIdentityGap | undefined =>
  KNOWN_IDENTITY_GAPS.find((gap) => gap.path.test(path) && gap.pattern.test(line));

export const findEvieIdentityProblems = (
  repoRoot: string,
  options: { readonly files?: ReadonlyArray<string> } = {},
): EvieIdentityReport => {
  const problems: EvieIdentityProblem[] = EVIE_IDENTITY_FILES.flatMap((entry) =>
    checkIdentityFile(repoRoot, entry),
  );
  const gaps: EvieIdentityProblem[] = [];
  const files = options.files ?? IDENTITY_SCAN_ROOTS.flatMap((root) => listFiles(repoRoot, root));

  for (const path of files) {
    const absolute = NodePath.join(repoRoot, path);
    if (!NodeFS.existsSync(absolute)) continue;
    const lines = NodeFS.readFileSync(absolute, "utf8").split("\n");
    lines.forEach((line, index) => {
      if (isCommentLine(path, line)) return;
      // 一行可能同时踩到多条规则：命中一条豁免/缺口后继续查这条行上的其它规则。
      for (const rule of OFFICIAL_IDENTITY_PATTERNS) {
        if (!rule.pattern.test(line)) continue;
        if (isExempt(path, rule.id, line)) continue;
        const problem: EvieIdentityProblem = {
          path,
          line: index + 1,
          rule: rule.id,
          why: rule.why,
          fix: rule.fix,
        };
        const gap = knownGap(path, line);
        if (gap) {
          gaps.push({ path, line: index + 1, rule: rule.id, why: gap.why, fix: gap.fix });
        } else {
          problems.push(problem);
        }
      }
    });
  }

  return { problems, gaps };
};

/** 一行一条，含位置、原因、改法。CI 日志和失败 Issue 直接贴这段。 */
export const formatEvieIdentityProblem = (problem: EvieIdentityProblem): string => {
  const location = problem.line === undefined ? problem.path : `${problem.path}:${problem.line}`;
  return `${location}: ${problem.why}。${problem.fix}。`;
};
