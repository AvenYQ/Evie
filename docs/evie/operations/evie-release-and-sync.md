# Evie 的发布与同步

Evie 不手工维护上游代码：Mac mini 每天 04:40 用 `weft/publish.sh`（launchd 任务
`weft/launchd/app.evie.publish.plist` → `weft/publish-daily.sh`）把官方 nightly tag 合进来，测完在本机打包，
发到 `AvenYQ/Evie` 的 release；两台电脑（包括 Mac mini 自己）都从 release 自更新。日志在
`~/Library/Logs/Evie/publish.log`，失败会弹系统通知。`evie-release.yml` 只留作手动触发的备用（Mac mini 不可用时）。

```bash
./weft/publish.sh           # 合官方 → 和 CI 相同的检查 → 打包（不安装）→ push evie/main → gh release create
./weft/publish.sh --force   # 没有新提交也重新发布
cp weft/launchd/app.evie.publish.plist ~/Library/LaunchAgents/ && \
  launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/app.evie.publish.plist   # 安装每日任务
```

本机打包不跑 `scripts/smoke-desktop-app.ts`：macOS 上 Electron 的 userData 不随 HOME 变，正在运行的 Evie
会让第二个实例直接退出。改界面后先 `./weft/build.sh` 装到本机看过，再发布。规则见 [../AGENTS.md](../AGENTS.md)，
身份清单见 [../internals/evie-identity.md](../internals/evie-identity.md)。

## 1. 备用：GitHub 上的 `evie-release.yml`（手动触发）

1. **合 nightly**：`git fetch` 官方 tag，取最大的 `v*-nightly.*`；已包含就跳过发布；
   否则 `git merge --no-edit -m "Merge official <tag> into Evie" <tag>`。冲突就 `git merge --abort` 并开
   Issue「同步官方 <tag> 时有冲突」，本次不发版。
2. **Check Evie**：`node scripts/check-evie-identity.ts` → `vp test run .evie.test` →
   `apps/web` 的 `src/weft` 动效测试 + `apps/desktop` 的 `src/weft`、`src/updates`，各自再 `typecheck`。
3. **Build**：`weft/version.sh` 按 `v<core>-nightly.<UTC 日期>.<当天秒数>` 算版本号（本机包和 CI 包可直接比新旧），
   `scripts/build-desktop-artifact.ts` 打 arm64 zip，产出 `release-evie/`。
4. **Verify**：解包检查 `CFBundleDisplayName == Evie`、`CFBundleIdentifier == app.evie.desktop`、
   `Assets.car`、Connect 配置，再跑 `scripts/smoke-desktop-app.ts --brand Evie`。
5. **Publish**：`git push origin HEAD:evie/main`，`gh release create v<version>`。
   失败则开 Issue「Evie 打包失败」。

`workflow_dispatch` 的 `build_only` 只打包当前 `evie/main`，不合上游。

## 2. 本地同步：`weft/sync.sh`

和 CI 走同一条 `git merge`，所以本地能提前撞出 CI 会撞的冲突：

```bash
./weft/sync.sh                  # 合最新 v*-nightly.* tag，跑守卫和测试，然后打包安装到 /Applications
./weft/sync.sh --no-build       # 只同步 + 守卫 + 测试（无新 tag 时幂等退出 0）
./weft/sync.sh v0.1.14-nightly.20261127.1   # 合指定 tag
```

它做的事：确认工作区干净 → `git switch evie/main` → 拉上游 tag → 打 `weft/backup-before-sync` 备份 tag →
`git merge --no-edit` → 跑 `node scripts/check-evie-identity.ts` 与 `vp test run .evie.test` → `weft/build.sh`。
不 rebase（rebase 会重写 Evie 提交号，并且把冲突拆到每个提交上）。

`weft/build.sh` 自己的门禁：`CFBundleIdentifier == app.evie.desktop`、`CFBundleURLSchemes` 含 `evie`、
`Assets.car` / `CFBundleIconName`、`app-update.yml`、Connect 配置齐全，缺一个就退出。

## 3. 冲突处理

冲突时脚本会列出文件并退出 2（合并停在中间状态）。按 [../AGENTS.md](../AGENTS.md) 第 6 节的策略表改，
`git add` + `git commit` 结束这次合并，然后重跑 `./weft/sync.sh --no-build`：

- 身份文件：取上游结构，把 `evieIdentity` 的常量引用贴回去，然后 `node scripts/check-evie-identity.ts`
  必须绿。
- 上游文件里的 1~2 行钩子：以上游代码为主，钩子重新贴回；上游把逻辑搬走就把钩子搬过去。
- Evie 自有目录、`*.evie.test.*`、`paths-ignore` 的文档：取我方。
- `apps/mobile`、`apps/marketing`、`infra/relay`：取上游。
- 合并完重新生成 `apps/web/src/routeTree.gen.ts`；`pnpm-lock.yaml` 冲突就重新 `pnpm install`，别手拼。

## 4. 发版前

- 确认 `node scripts/check-evie-identity.ts`、`vp test run .evie.test`、受影响包 `typecheck` 全绿。
- 动到打包/身份点时本地跑一次 `./weft/build.sh`，确认装上的包 bundle id 与 scheme 正确。
- 推送 `evie/main` 会立刻发版：**先问用户**，不要自行 push。

## 5. 每次合并官方都要复核的上游测试清单

改名时我们直接改了一批上游测试的期望值（`T3 Code` → `Evie`、`~/.t3` → `~/.evie`、`com.t3tools.t3code` → `app.evie.desktop` 等）。
这些文件属于上游，上游每次改动都该看一眼：**我们的期望值可能被上游改回去，或者上游把断言搬到了别的文件**。
所以每次合完 nightly（`./weft/sync.sh --no-build` 之后、推送之前）逐个确认下列文件里 Evie 的期望值还在；
不在就按上游结构补回来，然后 `node scripts/check-evie-identity.ts` + 对应包的 `vp test run <文件>` 必须绿。

清单来源（新增改动的上游测试后同步刷新本表）：

```bash
git diff --name-only evie/main HEAD -- '*.test.ts' '*.test.tsx' | grep -v '\.evie\.test\.'
```

- `apps/desktop/src/app/DesktopAppIdentity.test.ts`
- `apps/desktop/src/app/DesktopClerk.test.ts`
- `apps/desktop/src/app/DesktopCliCommand.test.ts`
- `apps/desktop/src/app/DesktopEnvironment.test.ts`
- `apps/desktop/src/app/DesktopLifecycle.test.ts`
- `apps/desktop/src/app/DesktopLinuxUrlHandler.test.ts`
- `apps/desktop/src/app/DesktopPreReadyFileSystem.test.ts`
- `apps/desktop/src/app/DesktopPreReadyPlatform.test.ts`
- `apps/desktop/src/app/DesktopUserData.test.ts`
- `apps/desktop/src/backend/DesktopBackendRecovery.test.ts`
- `apps/desktop/src/window/DesktopWindow.test.ts`
- `apps/server/src/auth/EnvironmentAuth.test.ts`
- `apps/server/src/cli/app.test.ts`
- `apps/server/src/cli/config.test.ts`
- `apps/server/src/cli/theme.test.ts`
- `apps/server/src/cliCompileCache.test.ts`
- `apps/server/src/cloud/bootService.test.ts`
- `apps/server/src/cloud/selfUpdate.test.ts`
- `apps/server/src/serverRuntimeState.test.ts`
- `apps/server/src/storageCleanup.test.ts`
- `apps/web/src/components/desktopUpdate.logic.test.ts`
- `packages/shared/src/devHome.test.ts`
- `packages/shared/src/promptLinks.test.ts`
- `packages/shared/src/providerAuthReturnUrl.test.ts`
- `scripts/build-desktop-artifact.test.ts`
- `scripts/dev-runner.test.ts`
