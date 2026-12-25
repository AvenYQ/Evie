// oxlint-disable effecttsgo/node-builtin-import -- Read-only repository governance guard run by weft/verify.sh and CI.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface EvieGovernanceProblem {
  readonly path: string;
  readonly line?: number;
  readonly rule:
    | "burn-down-addition"
    | "burn-down-stale"
    | "feature-migration-isolation"
    | "frozen-upstream-surface"
    | "upstream-orchestration-drift"
    | "upstream-identity-test"
    | "hardcoded-dev-origin"
    | "tool-layer-store-bypass"
    | "duplicate-bot-test-harness";
  readonly why: string;
  readonly fix: string;
}

const FROZEN_BURN_DOWN_SETS: Readonly<Record<string, ReadonlySet<string>>> = {
  EVIE_TASKS_SOURCE_BURN_DOWN: new Set([
    "packages/tasks-contracts/src/v1/automations.ts",
    "packages/tasks-contracts/src/v1/tasks.ts",
    "packages/tasks-server/src/agents/TaskSourceWake.ts",
    "packages/tasks-server/src/context/AgentQueues.ts",
    "packages/tasks-server/src/persistence/TaskRepository.ts",
    "packages/tasks-server/src/persistence/migrations/012_TaskTriggerSemantics.ts",
    "packages/tasks-server/src/persistence/migrations/020_TaskAudienceAndKind.ts",
    "packages/tasks-server/src/persistence/migrations/021_TaskScheduleEntries.ts",
    "packages/tasks-server/src/persistence/migrations/024_TaskAutomationRank.ts",
    "packages/tasks-server/src/persistence/migrations/031_TasksNewestFirst.ts",
    "packages/tasks-server/src/schedule/followTaskState.ts",
    "packages/tasks-web/src/bots/botAutosave.ts",
    "packages/tasks-web/src/markdown/MarkdownEditor.tsx",
    "packages/tasks-web/src/markdown/markdownEditorCore.ts",
    "packages/tasks-web/src/markdown/markdownFormat.ts",
    "packages/tasks-web/src/planner/data/automationStore.ts",
    "packages/tasks-web/src/planner/data/hooks.ts",
    "packages/tasks-web/src/planner/data/pendingOps.ts",
    "packages/tasks-web/src/planner/data/plannerStore.ts",
    "packages/tasks-web/src/planner/logic/dndPlanning.ts",
    "packages/tasks-web/src/planner/logic/handOff.ts",
    "packages/tasks-web/src/planner/reminders/TaskReminderNotifications.tsx",
    "packages/tasks-web/src/planner/ui/AutomationWindow.tsx",
    "packages/tasks-web/src/planner/ui/FloatingWindow.tsx",
    "packages/tasks-web/src/planner/ui/PlannerLayout.tsx",
    "packages/tasks-web/src/planner/ui/PlannerView.tsx",
    "packages/tasks-web/src/planner/ui/ReminderSettings.tsx",
    "packages/tasks-web/src/planner/ui/RunSummary.tsx",
    "packages/tasks-web/src/planner/ui/TaskList.tsx",
    "packages/tasks-web/src/planner/ui/TaskRow.tsx",
    "packages/tasks-web/src/planner/ui/WeekCalendar.tsx",
    "packages/tasks-web/src/planner/ui/plannerContext.ts",
    "packages/tasks-web/src/planner/ui/tasksViewGate.ts",
    "packages/tasks-web/src/planner/windows/windowStore.ts",
    "packages/tasks-web/src/ui/AgentsView.tsx",
    "packages/tasks-web/src/ui/AutomationsRoute.tsx",
    "packages/tasks-web/src/ui/DetailSidebar.tsx",
    "packages/tasks-web/src/ui/TagChipsField.tsx",
    "packages/tasks-web/src/ui/TaskNavigationRunCounts.tsx",
    "packages/tasks-web/src/ui/TaskThreadRunCounts.tsx",
    "packages/tasks-web/src/ui/TasksRoute.tsx",
    "packages/tasks-web/src/ui/TasksView.tsx",
    "packages/tasks-web/src/ui/WorkspaceViewLayout.tsx",
    "packages/tasks-web/src/ui/projectFilter.ts",
    "packages/tasks-web/src/ui/usePagesProjectFilter.ts",
    "packages/tasks-web/src/ui/useTaskPages.ts",
    "packages/tasks-web/src/ui/useWorkspaceData.ts",
  ]),
  EVIE_TASKS_TEST_BURN_DOWN: new Set([
    "packages/tasks-server/src/agents/TaskAgentService.v2.integration.test.ts",
    "packages/tasks-server/src/agents/TaskTriggerSemantics.test.ts",
    "packages/tasks-server/src/inbox/InboxProject.test.ts",
    "packages/tasks-server/src/instructionUpdates/InstructionUpdateTools.test.ts",
    "packages/tasks-server/src/mcp/McpToolSchemas.test.ts",
    "packages/tasks-server/src/tools/ScheduleTools.test.ts",
    "packages/tasks-server/src/tools/TaskCreateBatch.test.ts",
    "packages/tasks-server/src/tools/InstructionsTools.test.ts",
    "packages/tasks-web/src/bots/botAutosave.test.ts",
    "packages/tasks-web/src/environmentApi.test.ts",
    "packages/tasks-web/src/planner/data/automationStore.test.ts",
    "packages/tasks-web/src/planner/data/plannerStore.test.ts",
    "packages/tasks-web/src/settings/InstructionsSettingsPage.test.ts",
    "packages/tasks-web/src/ui/environmentRunCounts.test.ts",
    "packages/tasks-web/src/ui/taskLiveUpdates.test.ts",
    "packages/tasks-web/src/ui/tasksPanelCache.test.ts",
    "packages/tasks-web/src/ui/threadRunCounts.test.ts",
  ]),
  EVIE_TASKS_DOM_TEST_ALLOWLIST: new Set([
    "packages/tasks-web/src/markdown/markdownEditorSession.test.ts",
  ]),
};

export const UPSTREAM_IDENTITY_TEST_FILES: ReadonlyArray<string> = [
  "apps/desktop/src/app/DesktopAppIdentity.test.ts",
  "apps/desktop/src/app/DesktopClerk.test.ts",
  "apps/desktop/src/app/DesktopCliCommand.test.ts",
  "apps/desktop/src/app/DesktopEnvironment.test.ts",
  "apps/desktop/src/app/DesktopLifecycle.test.ts",
  "apps/desktop/src/app/DesktopLinuxUrlHandler.test.ts",
  "apps/desktop/src/app/DesktopPreReadyFileSystem.test.ts",
  "apps/desktop/src/app/DesktopPreReadyPlatform.test.ts",
  "apps/desktop/src/app/DesktopUserData.test.ts",
  "apps/desktop/src/backend/DesktopBackendRecovery.test.ts",
  "apps/desktop/src/window/DesktopWindow.test.ts",
  "apps/server/src/cli/app.test.ts",
  "apps/server/src/cli/config.test.ts",
  "apps/server/src/cli/theme.test.ts",
  "apps/server/src/cliCompileCache.test.ts",
  "apps/server/src/cloud/bootService.test.ts",
  "apps/server/src/cloud/selfUpdate.test.ts",
  "apps/server/src/serverRuntimeState.test.ts",
  "apps/server/src/storageCleanup.test.ts",
  "apps/web/src/components/desktopUpdate.logic.test.ts",
  "packages/shared/src/devHome.test.ts",
  "packages/shared/src/promptLinks.test.ts",
  "packages/shared/src/providerAuthReturnUrl.test.ts",
  "scripts/build-desktop-artifact.test.ts",
  "scripts/dev-runner.test.ts",
];

const FROZEN_UPSTREAM_DIRS = ["apps/mobile/src", "apps/marketing/src", "infra/relay/src"] as const;
const FEATURE_MIGRATION_DIRS = ["packages/tasks-server/src", "apps/server/src/product"] as const;

/**
 * Frozen burn-down allowlist of Evie-added files inside upstream `apps/server/src/orchestration-v2`.
 * New Evie features (Bot Rooms, Prompt Apps, Crystallize, Resources, Todos, etc.) must live in
 * `packages/tasks-*` or `apps/server/src/weft` with zero new additions here.
 */
const FROZEN_ORCHESTRATION_V2_EVIE_TESTS = new Set([
  "apps/server/src/orchestration-v2/PromptSuggestionWorker.evie.test.ts",
  "apps/server/src/orchestration-v2/ReadOnlyThreads.evie.test.ts",
  "apps/server/src/orchestration-v2/assistantStreaming.evie.test.ts",
  "apps/server/src/orchestration-v2/sidebarHidden.evie.test.ts",
  "apps/server/src/orchestration-v2/subagentCompletionWakeCompat.evie.test.ts",
  "apps/server/src/orchestration-v2/threadProjectMove.evie.test.ts",
]);

const ORCHESTRATION_V2_FORBIDDEN_FEATURE_RE =
  /@t3tools\/tasks-|\/weft\/|\b(?:bot_room|botRoom|bot_consult|botConsult|prompt_app|promptApp|crystallize|threadResources|evie_triage|evie_todo)/;

/** Legacy single-line hook in ProjectionStore.ts frozen at Phase 0 (burn-down: do not add more). */
const FROZEN_ORCHESTRATION_V2_WEFT_HOOKS = new Set([
  "apps/server/src/orchestration-v2/ProjectionStore.ts:../weft/evieImportedRecovery.ts",
]);

/** Frozen cap on Evie-specific schema markers in `packages/contracts/src/orchestrationV2.ts`. */
const ORCHESTRATION_V2_CONTRACT_EVIE_MARKER_CAP = 4;

const EVIE_MARKER_IN_TEST =
  /\b(?:Evie|EVIE_[A-Z0-9_]+|evie:\/\/|evie-dev|evie-backend-recovery|app\.evie\.desktop)\b|\/evie\/|\.evie\b/;
const EVIE_LEAK_IN_FROZEN =
  /\b(?:evieIdentity|EVIE_[A-Z0-9_]+|@t3tools\/tasks-)\b|\/(?:weft|product)\//;
const COMMENT_LINE = /^\s*(?:\/\/|\*|\/\*|#)/;
const TEST_FILE = /\.(?:test|spec|testkit|browser\.test)\.[cm]?[jt]sx?$/;

const toPosix = (value: string): string => value.split(NodePath.sep).join("/");

const walkFiles = (repoRoot: string, relDir: string): ReadonlyArray<string> => {
  const absRoot = NodePath.join(repoRoot, relDir);
  if (!NodeFS.existsSync(absRoot)) return [];
  const results: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      const full = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else results.push(toPosix(NodePath.relative(repoRoot, full)));
    }
  };
  visit(absRoot);
  return results.sort();
};

const lineOf = (text: string, needle: string): number | undefined => {
  const idx = text.indexOf(needle);
  return idx < 0 ? undefined : text.slice(0, idx).split("\n").length;
};

export const findEvieGovernanceProblems = (
  repoRoot: string,
): ReadonlyArray<EvieGovernanceProblem> => {
  const problems: EvieGovernanceProblem[] = [];
  const isFullRepo = NodeFS.existsSync(
    NodePath.join(repoRoot, "packages/shared/src/evieIdentity.ts"),
  );

  const viteConfigPath = NodePath.join(repoRoot, "vite.config.ts");
  if (NodeFS.existsSync(viteConfigPath)) {
    const viteText = NodeFS.readFileSync(viteConfigPath, "utf8");
    const checkDiskExistence = NodeFS.existsSync(NodePath.join(repoRoot, "packages/tasks-web"));
    for (const [arrayName, allowed] of Object.entries(FROZEN_BURN_DOWN_SETS)) {
      const match = new RegExp(`const\\s+${arrayName}[^=]*=\\s*\\[([\\s\\S]*?)\\];`).exec(viteText);
      if (!match?.[1]) continue;
      for (const itemMatch of match[1].matchAll(/"([^"]+)"/g)) {
        const entry = itemMatch[1];
        if (!entry) continue;
        const line = lineOf(viteText, `"${entry}"`);
        if (!allowed.has(entry)) {
          problems.push({
            path: "vite.config.ts",
            ...(line === undefined ? {} : { line }),
            rule: "burn-down-addition",
            why: `${arrayName} 新增了未授权豁免文件 ${entry}（burn-down 列表只减不增）`,
            fix: `直接修复 ${entry} 的 lint/测试问题并从 ${arrayName} 移除`,
          });
        } else if (checkDiskExistence && !NodeFS.existsSync(NodePath.join(repoRoot, entry))) {
          problems.push({
            path: "vite.config.ts",
            ...(line === undefined ? {} : { line }),
            rule: "burn-down-stale",
            why: `${arrayName} 中的 ${entry} 已不存在或已迁移，残留无效豁免`,
            fix: `从 vite.config.ts 的 ${arrayName} 数组中删除 ${entry}`,
          });
        }
      }
    }
  }

  for (const dir of FEATURE_MIGRATION_DIRS) {
    for (const rel of walkFiles(repoRoot, dir)) {
      if (!/\.[cm]?[jt]sx?$/.test(rel) || TEST_FILE.test(rel)) continue;
      const lines = NodeFS.readFileSync(NodePath.join(repoRoot, rel), "utf8").split("\n");
      lines.forEach((line, index) => {
        if (COMMENT_LINE.test(line)) return;
        if (line.includes("effect_sql_migrations")) {
          problems.push({
            path: rel,
            line: index + 1,
            rule: "feature-migration-isolation",
            why: "Evie 自有模块生产代码触碰了上游官方迁移表 effect_sql_migrations",
            fix: "改用 FeatureMigrations 与独立表 feature_migration_history，避免与上游迁移号冲突",
          });
        }
      });
    }
  }

  const upstreamMigrationsPath = NodePath.join(
    repoRoot,
    "apps/server/src/persistence/Migrations.ts",
  );
  if (NodeFS.existsSync(upstreamMigrationsPath)) {
    const text = NodeFS.readFileSync(upstreamMigrationsPath, "utf8");
    if (/(?:tasks-server|\/product\/|feature_migration_history)/.test(text)) {
      problems.push({
        path: "apps/server/src/persistence/Migrations.ts",
        rule: "feature-migration-isolation",
        why: "上游官方 Migrations.ts 混入了 Evie 自有迁移引用",
        fix: "保持官方 Migrations.ts 纯净，Evie 迁移统一经 apps/server/src/product/FeatureMigrations.ts 注册",
      });
    }
  }

  for (const dir of FROZEN_UPSTREAM_DIRS) {
    for (const rel of walkFiles(repoRoot, dir)) {
      if (rel.includes(".evie.")) {
        problems.push({
          path: rel,
          rule: "frozen-upstream-surface",
          why: `冻结上游目录 ${dir} 下出现了 Evie 私有文件`,
          fix: "apps/mobile、apps/marketing、infra/relay 整块取上游，将 Evie 代码迁回自有目录",
        });
        continue;
      }
      if (!/\.[cm]?[jt]sx?$/.test(rel)) continue;
      const lines = NodeFS.readFileSync(NodePath.join(repoRoot, rel), "utf8").split("\n");
      lines.forEach((line, index) => {
        if (COMMENT_LINE.test(line)) return;
        if (EVIE_LEAK_IN_FROZEN.test(line)) {
          problems.push({
            path: rel,
            line: index + 1,
            rule: "frozen-upstream-surface",
            why: `冻结上游目录 ${dir} 引用了 Evie 私有模块或常量`,
            fix: "移除对 evieIdentity / weft / product / tasks-* 的引用，保持冻结目录与上游一致",
          });
        }
      });
    }
  }

  for (const wfRel of walkFiles(repoRoot, ".github/workflows")) {
    if (wfRel === ".github/workflows/evie-release.yml" || !/\.ya?ml$/.test(wfRel)) continue;
    const text = NodeFS.readFileSync(NodePath.join(repoRoot, wfRel), "utf8");
    if (/\b(?:AvenYQ\/Evie|weft\/|evie\/main)\b/.test(text)) {
      problems.push({
        path: wfRel,
        rule: "frozen-upstream-surface",
        why: "官方 GitHub Actions workflow 被混入了 Evie 私有配置",
        fix: "官方 workflow 保持上游原样，Evie 发布逻辑只写在 .github/workflows/evie-release.yml 与 weft/",
      });
    }
  }

  for (const testRel of UPSTREAM_IDENTITY_TEST_FILES) {
    const abs = NodePath.join(repoRoot, testRel);
    if (!NodeFS.existsSync(abs)) {
      if (isFullRepo) {
        problems.push({
          path: testRel,
          rule: "upstream-identity-test",
          why: "登记的上游身份回归测试文件缺失（可能被上游重命名或删除）",
          fix: "核对上游迁移后的测试文件并补回 Evie 身份断言与 UPSTREAM_IDENTITY_TEST_FILES 列表",
        });
      }
      continue;
    }
    const text = NodeFS.readFileSync(abs, "utf8");
    if (!EVIE_MARKER_IN_TEST.test(text)) {
      problems.push({
        path: testRel,
        rule: "upstream-identity-test",
        why: "上游身份测试文件中已无任何 Evie 身份断言（多半在合并上游时被整份覆盖回 T3 Code）",
        fix: "恢复该测试中的 Evie / .evie / app.evie.desktop / EVIE_* 期望值并运行 vp test run 验证",
      });
    }
  }

  const originCheckTargets = [
    "package.json",
    "apps/web/package.json",
    "apps/server/package.json",
    "apps/desktop/package.json",
    ".env.example",
    ...walkFiles(repoRoot, "weft").filter((p) => p.endsWith(".sh")),
  ];
  for (const rel of originCheckTargets) {
    const abs = NodePath.join(repoRoot, rel);
    if (!NodeFS.existsSync(abs)) continue;
    const lines = NodeFS.readFileSync(abs, "utf8").split("\n");
    lines.forEach((line, index) => {
      if (COMMENT_LINE.test(line)) return;
      if (/\bVITE_(?:HTTP|WS)_URL\s*=/.test(line)) {
        problems.push({
          path: rel,
          line: index + 1,
          rule: "hardcoded-dev-origin",
          why: "脚本或配置写死了 VITE_HTTP_URL / VITE_WS_URL，会把 localhost 编进前端包并破坏远程配对访问",
          fix: "删除 VITE_HTTP_URL / VITE_WS_URL 赋值，保持 Vite 单源代理（/api、/ws）",
        });
      }
    });
  }

  for (const rel of walkFiles(repoRoot, "packages/tasks-server/src/tools")) {
    if (!/\.[cm]?[jt]sx?$/.test(rel) || TEST_FILE.test(rel)) continue;
    const lines = NodeFS.readFileSync(NodePath.join(repoRoot, rel), "utf8").split("\n");
    let getShellCalls = 0;
    lines.forEach((line, index) => {
      if (COMMENT_LINE.test(line)) return;
      if (line.includes("bot_private_workspaces")) {
        problems.push({
          path: rel,
          line: index + 1,
          rule: "tool-layer-store-bypass",
          why: "工具层直接引用了 bot_private_workspaces 表，绕过了领域服务边界",
          fix: "通过 BotWorkspaceService 执行工作区查询、显隐切换或回滚，工具层保持薄转发",
        });
      }
      const storeMethodMatch =
        /\b(?:projects|projectStore)\.(getShell|get|findActiveByWorkspaceRoot)\s*\(/.exec(line);
      if (storeMethodMatch?.[1]) {
        const method = storeMethodMatch[1];
        if (method === "getShell") {
          getShellCalls += 1;
        }
        const exceeded =
          method !== "getShell" ||
          getShellCalls > (rel === "packages/tasks-server/src/tools/TaskToolService.ts" ? 1 : 0);
        if (exceeded) {
          problems.push({
            path: rel,
            line: index + 1,
            rule: "tool-layer-store-bypass",
            why: `工具层直接调用了底层 ProjectStoreV2.${method}，绕过 BotWorkspaceService 或 TaskToolContextResolver`,
            fix: "改由 BotWorkspaceService.getWorkspace 或 TaskToolContextResolver 解析项目状态",
          });
        }
      }
    });
  }

  const botsDirFiles = walkFiles(repoRoot, "packages/tasks-server/src/bots");
  const botsFileSet = new Set(botsDirFiles);
  for (const rel of botsDirFiles) {
    const testMatch = /^packages\/tasks-server\/src\/bots\/([^/]+?)(?:\.evie)?\.test\.ts$/.exec(
      rel,
    );
    if (!testMatch?.[1]) continue;
    const stem = testMatch[1];
    const expectedModule = `packages/tasks-server/src/bots/${stem}.ts`;
    if (!botsFileSet.has(expectedModule)) {
      problems.push({
        path: rel,
        rule: "duplicate-bot-test-harness",
        why: `packages/tasks-server/src/bots 下新增了无对应生产模块 (${stem}.ts) 的平行测试文件`,
        fix: "将测试用例并入对应的 <Service>.evie.test.ts 并复用 BotWorkspaceService.testkit.ts",
      });
    }
    if (rel.endsWith(".evie.test.ts")) {
      const lines = NodeFS.readFileSync(NodePath.join(repoRoot, rel), "utf8").split("\n");
      lines.forEach((line, index) => {
        if (COMMENT_LINE.test(line)) return;
        if (
          line.includes("runExperimentalFeatureMigrations") ||
          line.includes("NodeSqliteClient.layer")
        ) {
          problems.push({
            path: rel,
            line: index + 1,
            rule: "duplicate-bot-test-harness",
            why: "在 *.evie.test.ts 中重复内联搭建了内存 SQLite 与 FeatureMigrations Harness",
            fix: "统一从 packages/tasks-server/src/bots/BotWorkspaceService.testkit.ts 导入共享 Harness",
          });
        }
      });
    }
  }

  for (const rel of walkFiles(repoRoot, "apps/server/src/orchestration-v2")) {
    if (rel.includes(".evie.") && !FROZEN_ORCHESTRATION_V2_EVIE_TESTS.has(rel)) {
      problems.push({
        path: rel,
        rule: "upstream-orchestration-drift",
        why: "在 upstream orchestration-v2 目录下新增了白名单外的 Evie 文件，会放大后续 nightly 合并冲突",
        fix: "将新能力放进 packages/tasks-server 或 apps/server/src/weft，保持上游编排层零新增",
      });
      continue;
    }
    if (!/\.[cm]?[jt]sx?$/.test(rel) || TEST_FILE.test(rel)) continue;
    const lines = NodeFS.readFileSync(NodePath.join(repoRoot, rel), "utf8").split("\n");
    lines.forEach((line, index) => {
      if (COMMENT_LINE.test(line)) return;
      if (ORCHESTRATION_V2_FORBIDDEN_FEATURE_RE.test(line)) {
        const isFrozenHook = [...FROZEN_ORCHESTRATION_V2_WEFT_HOOKS].some((entry) => {
          const [allowedPath, allowedSpec] = entry.split(":");
          return rel === allowedPath && allowedSpec !== undefined && line.includes(allowedSpec);
        });
        if (isFrozenHook) return;
        problems.push({
          path: rel,
          line: index + 1,
          rule: "upstream-orchestration-drift",
          why: "上游 orchestration-v2 生产代码新增了 Evie 私有特性耦合（tasks/weft/rooms/promptApps 等）",
          fix: "将特性编排与状态隔离到 packages/tasks-server 或 apps/server/src/weft，通过 extensionApi/Feature 接口接入",
        });
      }
    });
  }

  const orchV2ContractPath = NodePath.join(repoRoot, "packages/contracts/src/orchestrationV2.ts");
  if (NodeFS.existsSync(orchV2ContractPath)) {
    const lines = NodeFS.readFileSync(orchV2ContractPath, "utf8").split("\n");
    let evieMarkerCount = 0;
    lines.forEach((line, index) => {
      if (/\bEvie:/.test(line)) {
        evieMarkerCount += 1;
      }
      if (COMMENT_LINE.test(line)) return;
      if (ORCHESTRATION_V2_FORBIDDEN_FEATURE_RE.test(line)) {
        problems.push({
          path: "packages/contracts/src/orchestrationV2.ts",
          line: index + 1,
          rule: "upstream-orchestration-drift",
          why: "上游 orchestrationV2 线协议中新增了 Evie 私有特性字段/引用，会破坏官方手机端兼容性与 nightly 合并",
          fix: "将新契约定义在 packages/tasks-contracts/src/v1 或 packages/shared/src/evie*Contracts.ts",
        });
      }
    });
    if (evieMarkerCount > ORCHESTRATION_V2_CONTRACT_EVIE_MARKER_CAP) {
      problems.push({
        path: "packages/contracts/src/orchestrationV2.ts",
        rule: "upstream-orchestration-drift",
        why: `orchestrationV2.ts 中的 Evie 私有标记数 (${evieMarkerCount}) 超过冻结上限 (${ORCHESTRATION_V2_CONTRACT_EVIE_MARKER_CAP})`,
        fix: "不要继续向 orchestrationV2.ts 追加 Evie 字段，改用独立特征契约包",
      });
    }
  }

  return problems;
};

export const formatEvieGovernanceProblem = (problem: EvieGovernanceProblem): string => {
  const location = problem.line === undefined ? problem.path : `${problem.path}:${problem.line}`;
  return `${location} [${problem.rule}]: ${problem.why}。${problem.fix}。`;
};
