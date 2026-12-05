#!/usr/bin/env bash
# Evie：统一交付与发版门禁（唯一入口，严禁手工挑跑半套命令或跳过检查）。
# 用法：weft/verify.sh
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"
export PATH="$REPO/node_modules/.bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
# Shells started from inside Evie inherit this; it turns the Electron/Vite tools into plain Node.
unset ELECTRON_RUN_AS_NODE

echo "==> 1/8 身份与结构治理守卫 (check-evie-identity + check-evie-governance)"
node scripts/check-evie-identity.ts
node scripts/check-evie-governance.ts

echo "==> 2/8 Evie 主题、多语言词库与代码静态门禁 (build-themes + i18n-check + check-evie-zh + vp lint)"
node "$REPO/weft/build-themes.mjs" --check
node scripts/i18n-check.ts
node "$REPO/weft/check-evie-zh.mjs"
vp lint weft scripts/check-evie-identity.ts scripts/check-evie-governance.ts scripts/i18n-check.ts scripts/lib/evie-branding.ts scripts/lib/evie-governance.ts scripts/lib/evie-zh.ts scripts/lib/i18n-catalog-order.ts oxlint-plugin-t3code apps/desktop/src/weft apps/web/src/weft apps/web/src/product apps/web/src/sidebarSections apps/web/src/adaptiveSidebar apps/server/src/product packages/tasks-contracts packages/tasks-server packages/tasks-web

echo "==> 3/8 Evie 回归用例 (.evie.test)"
vp test run .evie.test

echo "==> 4/8 Tasks / Bots 包测试与 Typecheck"
vp run --filter @t3tools/tasks-contracts test
vp run --filter @t3tools/tasks-server test
vp run --filter @t3tools/tasks-web test
vp run --filter @t3tools/tasks-contracts --filter @t3tools/tasks-server --filter @t3tools/tasks-web typecheck

echo "==> 5/8 Web 浏览器回归测试（src/weft + src/sidebarSections + src/adaptiveSidebar）与 Typecheck"
(cd apps/web && vp test run src/weft src/sidebarSections src/adaptiveSidebar --retry 2 && vp run typecheck)

echo "==> 6/8 Desktop 测试（src/weft + src/updates）与 Typecheck"
(cd apps/desktop && vp test run src/weft src/updates && vp run typecheck)

echo "==> 7/8 Server & Shared Typecheck"
(cd apps/server && vp run typecheck)
(cd packages/shared && vp run typecheck)

echo "==> 8/8 门禁完成"
echo "✓ Evie 全部交付与发版门禁通过"
