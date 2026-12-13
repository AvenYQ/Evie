#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- Read-only Evie governance check run by weft/verify.sh.
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { findEvieGovernanceProblems, formatEvieGovernanceProblem } from "./lib/evie-governance.ts";

if (import.meta.main) {
  const repoRoot = NodePath.dirname(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)));
  const problems = findEvieGovernanceProblems(repoRoot);

  if (problems.length > 0) {
    console.error(`✗ check-evie-governance: 检测到 ${problems.length} 处 Evie 架构或边界违规：`);
    for (const problem of problems) {
      console.error(`  ${formatEvieGovernanceProblem(problem)}`);
    }
    process.exitCode = 1;
  } else {
    console.log(
      "✓ check-evie-governance: burn-down 只减不增、特性迁移表隔离、上游冻结域、25 项身份测试与单源代理全部合规。",
    );
  }
}
