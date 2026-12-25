// oxlint-disable effecttsgo/node-builtin-import -- Fixture tests for Evie structural governance checks.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { assert, describe, it } from "@effect/vitest";

import {
  findEvieGovernanceProblems,
  formatEvieGovernanceProblem,
  UPSTREAM_IDENTITY_TEST_FILES,
} from "./lib/evie-governance.ts";

const repoRoot = NodePath.dirname(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)));

const withFixture = (files: Readonly<Record<string, string>>) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "evie-governance-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const abs = NodePath.join(root, rel);
      NodeFS.mkdirSync(NodePath.dirname(abs), { recursive: true });
      NodeFS.writeFileSync(abs, content);
    }
    return findEvieGovernanceProblems(root);
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
};

describe("check-evie-governance", () => {
  it("当前仓库全绿：全部 5 类 Evie 结构治理门禁通过", () => {
    const problems = findEvieGovernanceProblems(repoRoot);
    assert.deepStrictEqual(problems.map(formatEvieGovernanceProblem), []);
    assert.strictEqual(UPSTREAM_IDENTITY_TEST_FILES.length, 25);
  });

  it("负例｜拦截向 EVIE_TASKS_SOURCE_BURN_DOWN 新增豁免文件", () => {
    const problems = withFixture({
      "vite.config.ts": `
        const EVIE_TASKS_SOURCE_BURN_DOWN: Array<string> = [
          "packages/tasks-web/src/bots/NewLeakyComponent.tsx",
        ];
      `,
    });
    assert.deepStrictEqual(
      problems.map((p) => p.rule),
      ["burn-down-addition"],
    );
    assert.include(formatEvieGovernanceProblem(problems[0]!), "NewLeakyComponent.tsx");
  });

  it("负例｜拦截 Evie 生产代码直接操作官方 effect_sql_migrations 表", () => {
    const problems = withFixture({
      "packages/tasks-server/src/persistence/BadMigration.ts": `
        export const sqlText = "INSERT INTO effect_sql_migrations VALUES (999)";
      `,
    });
    assert.deepStrictEqual(
      problems.map((p) => p.rule),
      ["feature-migration-isolation"],
    );
  });

  it("负例｜拦截冻结上游目录 apps/mobile 或官方 workflow 混入 Evie 私有引用", () => {
    const problems = withFixture({
      "apps/mobile/src/BadHook.ts": `import { EVIE_APP_ID } from "@t3tools/shared/evieIdentity";\nexport const x = EVIE_APP_ID;`,
      ".github/workflows/release.yml": "name: Release\nenv:\n  REPO: AvenYQ/Evie\n",
    });
    assert.deepStrictEqual(
      problems.map((p) => p.rule),
      ["frozen-upstream-surface", "frozen-upstream-surface", "frozen-upstream-surface"],
    );
  });

  it("负例｜拦截合并上游时把身份测试断言覆盖回官方 T3 Code", () => {
    const problems = withFixture({
      "packages/shared/src/devHome.test.ts": `
        import { describe, it, expect } from "vitest";
        describe("devHome", () => {
          it("uses .t3", () => expect(".t3").toBe(".t3"));
        });
      `,
    });
    assert.deepStrictEqual(
      problems.map((p) => p.rule),
      ["upstream-identity-test"],
    );
  });

  it("负例｜拦截在脚本或 package.json 中写死 VITE_HTTP_URL / VITE_WS_URL", () => {
    const problems = withFixture({
      "weft/dev-bad.sh": "#!/usr/bin/env bash\nexport VITE_WS_URL=ws://localhost:3773\n",
    });
    assert.deepStrictEqual(
      problems.map((p) => p.rule),
      ["hardcoded-dev-origin"],
    );
  });

  it("负例｜RFP-03 & S-02 拦截 tools/ 目录绕过 BotWorkspaceService 直写 bot_private_workspaces 或直调 getShell / get / findActiveByWorkspaceRoot", () => {
    const problems = withFixture({
      "packages/tasks-server/src/tools/ExtraBotTool.ts": `
        export const q = "DELETE FROM bot_private_workspaces WHERE project_id = 'p1'";
        export const lookup = (projects: { getShell: (id: string) => unknown }) => projects.getShell("p1");
        export const full = (projectStore: { get: (id: string) => unknown }) => projectStore.get("p1");
        export const byRoot = (projects: { findActiveByWorkspaceRoot: (r: string) => unknown }) =>
          projects.findActiveByWorkspaceRoot("/tmp/x");
      `,
    });
    assert.deepStrictEqual(
      problems.map((p) => p.rule),
      [
        "tool-layer-store-bypass",
        "tool-layer-store-bypass",
        "tool-layer-store-bypass",
        "tool-layer-store-bypass",
      ],
    );
  });

  it("负例｜RFP-04 拦截 bots/ 同目录新建无对应模块的平行测试文件或重复内联 SQLite Harness", () => {
    const problems = withFixture({
      "packages/tasks-server/src/bots/BotWorkspaceService.ts": "export const ok = true;\n",
      "packages/tasks-server/src/bots/BotWorkspaceVisibility.evie.test.ts": `
        import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
        const db = NodeSqliteClient.layer({ filename: ":memory:" });
        export { db };
      `,
    });
    assert.deepStrictEqual(
      problems.map((p) => p.rule),
      ["duplicate-bot-test-harness", "duplicate-bot-test-harness"],
    );
  });

  it("负例｜Phase 0 守门：拦截在 orchestration-v2 或 orchestrationV2.ts 新增白名单外 Evie 漂移", () => {
    const problems = withFixture({
      "apps/server/src/orchestration-v2/BotRoomsHook.evie.test.ts": "export const ok = true;\n",
      "apps/server/src/orchestration-v2/Orchestrator.ts":
        'import { x } from "@t3tools/tasks-server/bots/rooms";\nexport const y = x;\n',
      "packages/contracts/src/orchestrationV2.ts": `
        /** Evie: 1 */
        /** Evie: 2 */
        /** Evie: 3 */
        /** Evie: 4 */
        /** Evie: 5 */
        export const botRoomId = "room_1";
      `,
    });
    assert.deepStrictEqual(
      problems.map((p) => p.rule),
      [
        "upstream-orchestration-drift",
        "upstream-orchestration-drift",
        "upstream-orchestration-drift",
        "upstream-orchestration-drift",
      ],
    );
  });
});
