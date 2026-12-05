# Evie 工作规则

Evie 是 T3 Code 的 fork：官方是 `pingdotgg/t3code`，本仓是 `AvenYQ/Evie`，发布分支 `evie/main`。
Mac mini 每天用 `weft/publish.sh` 把最新的官方 `v*-nightly.*` tag **`git merge`** 进来，跑测试、
在本机打包 macOS app、发 release（GitHub 的 `evie-release.yml` 只作手动备用）。所以这里的第一原则是：**让每天的自动合并永远不冲突**。

根目录 `AGENTS.md`（上游规则）仍然生效，本文档只加 Evie 自己的约束；两者冲突时以本文档为准。
身份清单与数据目录见 [evie-identity.md](internals/evie-identity.md)，发布与同步流程见
[evie-release-and-sync.md](operations/evie-release-and-sync.md)。

## 1. 自己的代码放自己的目录

- Evie 自有目录：`weft/`、`apps/desktop/src/weft/`、`apps/web/src/weft/`、`apps/*/src/product/`、
  `docs/evie/`、`packages/tasks-*`（第 2 批起）。这些目录里的东西随便改，上游碰不到。
- 上游文件只有在必须接线时才动，一次 1~2 行（见下条）。
- `apps/mobile`、`apps/marketing`、`infra/relay` 一律整块取上游，Evie 不修改。官方 workflow 也不要改。

## 2. 官方文件里只插 1~2 行钩子

- 想在官方流程里加行为，做成独立模块（`src/product/*`、`src/weft/*`），再在上游入口插 1~2 行调用。
  这样上游改这个文件时，冲突范围就是那两行。
- 不要为了一个功能重排上游文件、改上游函数签名、改上游注释。需要改签名时优先加可选参数。
- 新功能用自己的表（`feature_migration_history`）和自己的命名空间，不碰官方 `effect_sql_migrations`
  和已有表名、路由名。

## 3. 测试命名 `*.evie.test.ts`

- 涉及**上游已有模块上的 Evie 行为**：新建同目录 `*.evie.test.ts`（Node/单元）或
  `*.evie.browser.test.tsx`（Web 浏览器）。**绝不修改上游 `*.test.ts`**——上游删改自己的测试文件时
  我们零冲突。
- Evie 自有目录内可以沿用普通命名，但统一用 `*.evie.test.ts` 更省心（守卫和 CI 都按这个后缀收）。
- 一次跑完全部 Evie 用例：`vp test run .evie.test`。

## 4. 三种伤到自己的方式

1. **按名字杀进程。** 本机同时跑着官方 T3 Code 和 Evie，`pkill -f t3`、`pgrep Evie | kill` 会顺手杀掉
   用户正在用的那个。只杀自己 spawn 时记下的 PID，或者先确认 `/proc/<pid>/cwd`（macOS 用
   `lsof -a -p <pid> -d cwd`）落在自己的 worktree 再动手。
2. **碰真实数据目录。** `~/.evie/userdata` 是 Evie 的活库，`~/.t3/userdata` 是官方 T3 Code 的活库，
   两个都不许起服务、不许读写打开、不许"清理一下"。只读拷贝可以，且必须走
   `apps/server/scripts/migrate-dev-db.ts` 的只读快照路径，不要 `cp` 一个开着 WAL 的库。
   跑 dev server 用 worktree 自己的 `.evie/`（已被 `.gitignore` 忽略）。
3. **写死 origin。** dev 是单源：不要设 `VITE_HTTP_URL` / `VITE_WS_URL`，Vite 会代理 `/api`、`/ws`、
   `/oauth`、`/.well-known`。设了就把 localhost 编进包里，远端浏览器和手机全连不上。

另外：改身份/路径时只改 `packages/shared/src/evieIdentity.ts` 的常量与引用，不要在业务代码里写字面量。

## 5. 统一交付门禁与防返工硬纪律

改完东西必须走**唯一入口** `./weft/verify.sh`（覆盖身份守卫、主题校验、`i18n-check` 与 `check-evie-zh` 中文漏翻/错译校验、全量 `.evie.test`、`tasks-*` 包测试、`apps/web` 的 `src/weft` 与 `src/sidebarSections` 浏览器测试及 `typecheck`、`apps/desktop` 测试及 `typecheck`、`apps/server` 与 `packages/shared` `typecheck`），任何一条红都别交付：

1. **严禁跳检与绕过门禁**：交付或发版前必须完整跑通 `./weft/verify.sh` 以及受改动文件的 `vp fmt --check`、`vp lint`、`vp run knip:check`。严禁手工挑跑半套命令，严禁使用 `git commit --no-verify` 绕过 pre-commit 钩子。
2. **唯一开发主仓原则**：禁止在 `~/.evie/.../brain/.../scratch/` 等临时目录另起独立 `git clone` 改代码；所有 Evie 开发必须在唯一主仓的 worktree 中进行，合入 `evie/main` 后及时清理已合并的旧分支与 worktree。手动发版时 `weft/publish.sh` 会扫描未合入本地分支并阻断，防止漏发已验证的修复。
3. **可见 UI 改动必须真实渲染截图自检**：凡改动侧边栏、弹窗、主题、组件排版等可见 UI，除补齐浏览器回归断言（必须传入真实外层属性如 `data-sidebar-compact="false"`，并对重复边框、字号层级、间距偏差加反向断言）外，**必须截取真实渲染图目视确认后再宣称完成**；改组件样式前必须先检查 `apps/web/src/weft/sidebar-compact.css`、`weft.css` 等全局样式层，禁止叠出双线或层级失调。
4. **严格区分「代码已提交」与「本机运行态已生效」**：涉及打包、自更新、代码签名、钥匙串/TCC 权限的改动，绝不允许在只提交到本地分支时说"已解决"；必须明确区分【分支已提交】【已发版上线】【本机 `/Applications/Evie.app` 实测校验通过】（如跑完 `./weft/local-signing.sh status` 确认 `TeamIdentifier` 与 `匹配结果：✓`）。动到打包/身份时再跑 `./weft/build.sh`（它自带 `CFBundleIdentifier == app.evie.desktop`、`evie://`、`Assets.car`、Connect 配置检查）。

第 2 批搬入的 `packages/tasks-*` 里有一部分代码写在上游这些规则到位之前。根 `vite.config.ts` 的
`EVIE_TASKS_SOURCE_BURN_DOWN` / `EVIE_TASKS_TEST_BURN_DOWN` / `EVIE_TASKS_DOM_TEST_ALLOWLIST`
登记了这些文件，对应的注释长度、effect 同步、React Compiler 依赖、测试时序、DOM 测试环境规则暂时
对它们关闭。规则是**只减不增**：文件改好后从数组里删掉，新文件一律不许加入，新代码必须直接达标。

## 6. 同步冲突策略（每日 CI 合 nightly 版）

`weft/sync.sh` 和 CI 用同一条命令：`git merge --no-edit <tag>`（不 rebase）。

| 冲突区域                                                                                                                                                                                          | 怎么取                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Evie 自有目录（`weft/`、`apps/*/src/weft \| product/`、`docs/evie/`、`*.evie.test.*`、将来的 `packages/tasks-*`）                                                                                 | 取我方（ours），正常情况不会冲突。                                                                                                                                                    |
| 身份单一信源与身份点（`evieIdentity.ts`、`DesktopStatePaths.ts`、`DesktopUserData.ts`、`ElectronProtocol.ts`、`DesktopEnvironment.ts`、`os-jank.ts`、`httpCors.ts`、`build-desktop-artifact.ts`） | 保留上游的结构改动，**把 Evie 常量引用贴回去**；合并完必须重跑 `node scripts/check-evie-identity.ts`。                                                                                |
| 上游文件里的 1~2 行底座钩子（`binMain.ts`、`binCli.ts`、`server.ts`、`ws.ts`、`McpHttpServer.ts`、`ServerEnvironment.ts`、`connection/runtime.ts`、`__root.tsx` 等）                              | 以上游代码为主，重新贴回钩子；上游把逻辑拆到新文件就把钩子迁过去。复查：`rg -n 'ServerProduct\|whenProductFeature\|isProductFeatureShown\|WEB_PRODUCT\|ProductSlots\|productFlags'`。 |
| Evie 动效/视觉改动（`Sidebar.tsx`、`SidebarChrome.tsx`、`ChatComposer.tsx`、`ChatView.tsx` 等）                                                                                                   | 接受上游的行为修正，保留 Evie 动效与 `weft/` 委托调用，跑 `apps/web/src/weft` 的浏览器测试。                                                                                          |
| 官方 `.github/workflows/*`                                                                                                                                                                        | 保持上游原样（它们带 `github.repository == 'pingdotgg/t3code'` 守卫，不会在这里触发）；`evie-release.yml` 保留我方。                                                                  |
| `apps/mobile`、`apps/marketing`、`infra/relay`                                                                                                                                                    | 整块取上游（theirs）。                                                                                                                                                                |
| 上游删/重写了某个 `*.test.ts`                                                                                                                                                                     | 接受删除或重写；Evie 的回归用例在 `*.evie.test.ts` 里，不受影响。                                                                                                                     |
| `apps/web/src/routeTree.gen.ts`、`pnpm-lock.yaml`                                                                                                                                                 | 合并后重新生成（`pnpm install` / web build），不手工拼。                                                                                                                              |
| 上游新增的 lint / Effect 诊断报在 Evie 代码上                                                                                                                                                     | 直接改代码达标，不建豁免表（`packages/tasks-*` 搬入的存量代码只走上面那三份 burn-down 列表，只减不增）。                                                                              |
| 官方正在迭代、将来会和第 2~4 批重叠的功能（Workflows、multi-repo projects 等）                                                                                                                    | 保持官方功能默认可用，不删代码；新功能走独立命名空间/路由，避免表名与路由名碰撞。                                                                                                     |

## 7. 发布前问用户

推送 `evie/main` 不再自动发版，发版由 `weft/publish.sh` 完成（每天 04:40 自动跑，也可手动）。要 push、要发版、
要动 `evie/main`、要改 `evie-release.yml` 之前先问用户；本分支开发正常提交即可，不要自行推送。
