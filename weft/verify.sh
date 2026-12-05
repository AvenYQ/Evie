#!/usr/bin/env bash
# Evie：统一交付与发版门禁（唯一入口，严禁手工挑跑半套命令或跳过检查）。
# 用法：weft/verify.sh
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"
export PATH="$REPO/node_modules/.bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
# Shells started from inside Evie inherit this; it turns the Electron/Vite tools into plain Node.
unset ELECTRON_RUN_AS_NODE

echo "==> 1/7 身份守卫 (check-evie-identity)"
node scripts/check-evie-identity.ts

echo "==> 2/7 Evie 主题产物校验 (build-themes --check)"
node "$REPO/weft/build-themes.mjs" --check

echo "==> 3/7 Evie 回归用例 (.evie.test)"
vp test run .evie.test

echo "==> 4/7 Tasks / Bots 包测试"
vp run --filter @t3tools/tasks-contracts --filter @t3tools/tasks-server --filter @t3tools/tasks-web test

echo "==> 5/7 Web 浏览器回归测试（src/weft + src/sidebarSections）与 Typecheck"
(cd apps/web && vp test run src/weft src/sidebarSections --retry 2 && vp run typecheck)

echo "==> 6/7 Desktop 测试（src/weft + src/updates）与 Typecheck"
(cd apps/desktop && vp test run src/weft src/updates && vp run typecheck)

echo "==> 7/7 Server & Shared Typecheck"
(cd apps/server && vp run typecheck)
(cd packages/shared && vp run typecheck)

echo "✓ Evie 全部交付与发版门禁通过"
