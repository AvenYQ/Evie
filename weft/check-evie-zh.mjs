#!/usr/bin/env node
// CLI wrapper around scripts/lib/evie-zh.ts for weft/verify.sh and weft/publish.sh.
import * as NodePath from "node:path";

import { findEvieZhProblems } from "../scripts/lib/evie-zh.ts";

const repoRoot = NodePath.resolve(import.meta.dirname, "..");
const report = findEvieZhProblems(repoRoot);

for (const err of report.semanticErrors) {
  console.error(`✗ ${err}`);
}
if (report.untranslated.length > 0) {
  console.error(
    `✗ 检测到 ${report.untranslated.length} 条 Bot 界面中文漏翻（apps/web/src/i18n/translations/zh.json）：`,
  );
  for (const item of report.untranslated.slice(0, 30)) {
    console.error(`  - ${item.key}: ${JSON.stringify(item.value)}`);
  }
}
if (report.semanticErrors.length > 0 || report.untranslated.length > 0) {
  process.exit(1);
}

console.log(
  `✓ check-evie-zh: ${report.checkedPlainCount} 条纯文本与 ${report.checkedInterpolatedCount} 条插值模板中文翻译完整，记忆词条无「内存」错译。`,
);
