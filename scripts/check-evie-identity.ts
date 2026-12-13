#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A read-only file check that CI and weft/sync.sh run.
// 只读守卫：合并上游 nightly 后确认 Evie 身份没退回官方（~/.t3、t3code://、com.t3tools.t3code），有回退就退出码 1。
// 规则表、允许名单、已知缺口在 scripts/lib/evie-branding.ts；它不改任何文件。
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { findEvieIdentityProblems, formatEvieIdentityProblem } from "./lib/evie-branding.ts";

if (import.meta.main) {
  const repoRoot = NodePath.dirname(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)));
  const { problems, gaps } = findEvieIdentityProblems(repoRoot);

  if (gaps.length > 0) {
    console.log(
      `已知缺口 ${gaps.length} 处（本批没改，不计入失败；改掉后删 KNOWN_IDENTITY_GAPS 里对应条目）：`,
    );
    for (const gap of gaps) console.log(`  · ${formatEvieIdentityProblem(gap)}`);
  }

  if (problems.length > 0) {
    console.error(`✗ check-evie-identity: ${problems.length} 处身份退回官方。`);
    for (const problem of problems) console.error(`  ${formatEvieIdentityProblem(problem)}`);
    console.error(
      "  改回 evieIdentity 的常量；确认是故意保留的，就在 scripts/lib/evie-branding.ts 的 IDENTITY_EXEMPTIONS 里写清理由。",
    );
    process.exitCode = 1;
  } else {
    console.log("✓ check-evie-identity: Evie 身份完整（appId、scheme、home、userData、更新源）。");
  }
}
