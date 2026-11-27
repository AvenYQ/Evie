# Evie 的身份与数据目录

Evie 和官方 T3 Code 要能**同机双开**：两个 app、两个数据库、两套 TCC/Keychain 身份、两个端口。
凡是写死官方值的地方，双开就会互相踢（单实例锁抢焦点、续跑同一个库、LaunchServices 劫持 scheme）。
规则见 [../AGENTS.md](../AGENTS.md)。

## 1. 单一信源

所有身份值集中在 `packages/shared/src/evieIdentity.ts`，别处只许引用常量，不许写字面量：

| 身份项                                             | 常量                                                              | Evie 值                                     | 官方 T3 Code 值                         |
| -------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------- | --------------------------------------- |
| 产品名                                             | `EVIE_PRODUCT_NAME`                                               | `Evie`                                      | `T3 Code`                               |
| macOS bundle id / AUMID / electron-builder `appId` | `EVIE_APP_ID` / `EVIE_DEVELOPMENT_APP_ID`                         | `app.evie.desktop` / `app.evie.desktop.dev` | `com.t3tools.t3code(.dev)`              |
| 数据根目录                                         | `EVIE_HOME_DIRECTORY_NAME`                                        | `.evie`                                     | `.t3`                                   |
| Electron `userData`                                | `EVIE_USER_DATA_DIR_NAME` / `EVIE_DEVELOPMENT_USER_DATA_DIR_NAME` | `Evie` / `Evie (Dev)`                       | `t3code-v2` / `t3code-dev`              |
| URL scheme                                         | `EVIE_PROTOCOL_SCHEME` / `EVIE_DEVELOPMENT_PROTOCOL_SCHEME`       | `evie` / `evie-dev`                         | `t3code` / `t3code-dev`                 |
| CLI 命令与可执行名                                 | `EVIE_CLI_COMMAND` / `EVIE_EXECUTABLE_NAME`                       | `evie`                                      | `t3` / `t3code`                         |
| 后台服务                                           | `EVIE_BOOT_SERVICE_NAME` / `EVIE_BOOT_SERVICE_LAUNCHD_LABEL`      | `evie` / `app.evie.desktop.service`         | `t3code` / `com.t3tools.t3code.service` |
| 崩溃恢复目录                                       | `EVIE_BACKEND_RECOVERY_DIR_NAME`                                  | `evie-backend-recovery`                     | `t3code-backend-recovery`               |
| V8 缓存目录                                        | `EVIE_COMPILE_CACHE_DIR_NAME`                                     | `evie`                                      | `t3code`                                |
| 更新源                                             | `EVIE_UPDATE_REPOSITORY` / `EVIE_RELEASES_URL`                    | `AvenYQ/Evie`                               | `pingdotgg/t3code`                      |

刻意保持官方值的内部名（不要改，改了就和上游、官方 Connect、ACP/MCP 客户端不兼容）：
`@t3tools/*` 包名、`T3CODE_*` 环境变量、`t3-code` MCP server key、`/.well-known/t3/environment`、
`t3-resource-monitor`、`https://app.t3.codes`（Evie 仍用官方 Connect）、`t3code://pair`（官方手机端只认它）。

`EVIE_*` 环境变量经 `packages/shared/src/evieEnv.ts` 复制成 `T3CODE_*`，`EVIE_*` 优先：
Desktop 由 `apps/desktop/src/weft/evieStartupEnvEffect.ts`（`main.ts` 第一行）执行，Server 由
`bin.ts` / `binCli.ts` 执行。**env 别名要早于任何读 `process.env` 的模块**。

## 2. 双开隔离边界（同机同时跑官方 T3 Code 与 Evie）

| 资源                         | 官方 T3 Code                 | Evie                       | 靠什么隔离                                                                           |
| ---------------------------- | ---------------------------- | -------------------------- | ------------------------------------------------------------------------------------ |
| 数据目录                     | `~/.t3`                      | `~/.evie`                  | `DesktopStatePaths.ts` / `os-jank.ts` / `devHome.ts` 引用 `EVIE_HOME_DIRECTORY_NAME` |
| Electron profile             | `t3code-v2`                  | `Evie`                     | `DesktopUserData.ts`；`SingletonLock` 与 Chromium 存储天然分开                       |
| macOS 权限、Keychain、单实例 | `com.t3tools.t3code`         | `app.evie.desktop`         | `DesktopEnvironment.ts`、`DesktopEarlyElectronStartup.ts`、`electron-launcher.mjs`   |
| URL scheme                   | `t3code://`                  | `evie://`                  | `ElectronProtocol.ts`；服务端 CORS 白名单 `httpCors.ts` 必须同步改，否则窗口被拒     |
| 本地端口                     | 从 `3773` 起                 | 顺延                       | `DesktopApp.ts` 顺序探测 `127.0.0.1` / `0.0.0.0` / `::`                              |
| CLI 命令                     | `~/.local/bin/t3`            | `~/.local/bin/evie`        | `DesktopCliShim.ts` / `DesktopCliCommand.ts`                                         |
| launchd / systemd            | `com.t3tools.t3code.service` | `app.evie.desktop.service` | `bootService.ts`、`serviceLauncher.ts`                                               |

`T3CODE_HOME` 覆盖仍然有效（冒烟测试和 `--base-dir` 用它指到临时目录）；`EVIE_HOME` 优先于它。

## 3. 首次迁移 `~/.t3 → ~/.evie`（第 1 批 T2 实现）

目标：用户装上 Evie 后第一次启动就能看到官方版的历史对话，而**不修改 `~/.t3` 的任何文件**。

- 触发条件（全部满足才迁）：非 dev、未显式指定 home、`~/.evie/userdata/.migrated-from-t3.json`
  不存在、目标库不存在、源库存在。冒烟测试与显式 `T3CODE_HOME` 天然免疫。
- 只读快照：用 SQLite `ATTACH 'file:...?mode=ro'` 导出，绝不 `cp` 一个开着 WAL 的库。
- 钝化运行态：清空 `orchestration_v2_effect_outbox` 等运行期/鉴权/自动触发表、停用 `scheduled_tasks`、
  把未终态的 run 置为 `interrupted`，并用 `ProjectionStoreV2.getRecoveryThreadIds` 验证全空，
  否则 Evie 一启动就会把官方正在跑的任务再跑一遍。
- 跳过：`environment-id`、`relay-clients/`、`clerk/`、`server-owner.sqlite*`、`logs/`、`caches/`
  （`environment-id` 必须重生成，否则双开时在 relay 上互踢）。
- 失败即回滚：先备份到 `~/.evie/backups/t3-import-<ts>/`，staging 全部成功才落盘。

T2 合并前以上属于**设计**，实际行为以 `apps/desktop/src/weft/evieFirstLaunchMigration.ts` 为准。
