#!/usr/bin/env bash
# Evie：在本机（Mac mini）合并官方、跑发版检查、打包，并发布到 AvenYQ/Evie 的 Releases。
# 每台电脑（包括这台）都从 Releases 自动更新，所以这里只打包、不安装。
# 用法：weft/publish.sh            有新提交才发布
#       weft/publish.sh --force    没有新提交也重新发布
# 每日定时任务见 weft/publish-daily.sh 与 weft/launchd/app.evie.publish.plist。
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
RELEASE_REPO="AvenYQ/Evie"
OUT="$REPO/release-weft"
cd "$REPO"
export PATH="$REPO/node_modules/.bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
# Shells started from inside Evie inherit this; it turns the Electron build tools into plain Node.
unset ELECTRON_RUN_AS_NODE

FORCE=0
for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    *) echo "✗ 未知参数：$arg" >&2; exit 1 ;;
  esac
done

# 1. 合并官方最新 nightly，并跑身份守卫和 Evie 自己的用例（不打包）。
"$REPO/weft/sync.sh" --no-build

# 2. 和上一次发布是同一个提交就不重复发。
HEAD_SHA="$(git rev-parse HEAD)"
LATEST_TARGET="$(gh release view -R "$RELEASE_REPO" --json targetCommitish -q .targetCommitish 2>/dev/null || true)"
if [[ "$FORCE" -eq 0 && "$LATEST_TARGET" == "$HEAD_SHA" ]]; then
  echo "✓ 自上次发布（$(git rev-parse --short HEAD)）以来没有新提交，不发布。"
  exit 0
fi

# 3. 和原来 GitHub 发版任务相同的检查。
vp run --filter @t3tools/tasks-contracts --filter @t3tools/tasks-server --filter @t3tools/tasks-web test
(cd apps/web && vp test run src/weft --retry 2 && vp run typecheck)
(cd apps/desktop && vp test run src/weft src/updates && vp run typecheck)
(cd apps/server && vp run typecheck)
(cd packages/shared && vp run typecheck)

# 4. 打包（不安装）。
WEFT_SKIP_INSTALL=1 "$REPO/weft/build.sh"
ZIP="$(find "$OUT" -maxdepth 1 -name 'Evie-*-arm64.zip' | head -1)"
FEED="$(find "$OUT" -maxdepth 1 -name '*-mac.yml' | head -1)"
[[ -n "$ZIP" && -f "$ZIP.blockmap" && -n "$FEED" ]] \
  || { echo "✗ 打包产物不全（zip / blockmap / *-mac.yml）" >&2; exit 1; }
VERSION="$(basename "$ZIP" | sed -E 's/^Evie-(.*)-arm64\.zip$/\1/')"

# 5. 推送提交，再发布；两台电脑的 Evie 会从这个 Release 自动更新。
git push origin "HEAD:evie/main"
OFFICIAL="$(git describe --tags --abbrev=0 --match 'v*-nightly.*' HEAD 2>/dev/null || echo 未知)"
gh release create "v$VERSION" -R "$RELEASE_REPO" --target "$HEAD_SHA" --title "Evie $VERSION" \
  --notes "$(printf '基于官方 T3 Code %s。\n\nEvie 提交：%s（在 Mac mini 本地打包发布）' "$OFFICIAL" "$(git rev-parse --short HEAD)")" \
  "$ZIP" "$ZIP.blockmap" "$FEED"
echo "✓ 已发布 Evie $VERSION"
