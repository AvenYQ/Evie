#!/usr/bin/env bash
# Evie：把最新的官方 nightly tag 合进 weft/main，跑身份守卫与 Evie 测试，然后打包安装。
# 和 .github/workflows/evie-release.yml 走同一条路（git merge --no-edit <tag>），本地跑一遍
# 就能提前撞出 CI 会撞的冲突，而不是等它开 Issue。
#   ./weft/sync.sh                 合最新 v*-nightly.* tag + 打包 + 安装
#   ./weft/sync.sh v0.1.14-nightly.20261127.1   合指定 tag
#   ./weft/sync.sh --no-build      只同步、跑守卫和测试，不打包
#   ./weft/sync.sh --no-build <tag>
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
BRANCH="weft/main"
APP_NAME="Evie"
cd "$REPO"
export PATH="$REPO/node_modules/.bin:$PATH"

BUILD=1
TAG=""
for arg in "$@"; do
  case "$arg" in
    --no-build) BUILD=0 ;;
    -*) echo "✗ 未知参数：$arg" >&2; exit 1 ;;
    *)
      if [[ -n "$TAG" ]]; then
        echo "✗ 只能给一个 tag（已经有 ${TAG}，又来 ${arg}）" >&2
        exit 1
      fi
      TAG="$arg"
      ;;
  esac
done

if [[ -n "$(git status --porcelain)" ]]; then
  echo "✗ 有未提交的改动，先提交或 stash 再同步。" >&2
  git status --short >&2
  exit 1
fi
git switch -q "$BRANCH"

# tag 可能还没落在本地：先拉一次，离线就用手上已有的。
git fetch -q --no-tags upstream 'refs/tags/v*-nightly.*:refs/tags/v*-nightly.*' 2>/dev/null \
  || echo "! 拉取 upstream tag 失败（离线？），用本地已有的 tag 继续。"
if [[ -z "$TAG" ]]; then
  TAG="$(git tag -l 'v*-nightly.*' --sort=-v:refname | head -1)"
fi
[[ -n "$TAG" ]] || { echo "✗ 找不到 v*-nightly.* tag，先 git fetch upstream 的 tag。" >&2; exit 1; }
git rev-parse -q --verify "refs/tags/$TAG" >/dev/null \
  || { echo "✗ 本地没有 tag ${TAG}：先 git fetch upstream 'refs/tags/${TAG}:refs/tags/${TAG}'。" >&2; exit 1; }

if git merge-base --is-ancestor "$TAG" HEAD; then
  echo "✓ weft/main 已经包含 ${TAG}，不需要合并。"
else
  # 出问题时可 git reset --hard weft/backup-before-sync 回到合并前。
  git tag -f weft/backup-before-sync >/dev/null
  echo "官方：$(git describe --tags --abbrev=0 --match 'v*-nightly.*' HEAD 2>/dev/null || echo 未知) → $TAG"
  # 和 CI 一致：merge，不 rebase。rebase 会让每次同步都重写 Evie 的提交号，
  # 且冲突一条条落在每个提交上；merge 只在合并点处理一次。
  if ! git merge --no-edit -m "Merge official ${TAG} into Evie" "$TAG"; then
    echo
    echo "✗ 和官方 ${TAG} 冲突了。冲突文件："
    git diff --name-only --diff-filter=U
    cat <<'GUIDE'
  按 docs/evie/AGENTS.md 的冲突策略表处理：
    · Evie 自有目录（weft/、apps/*/src/weft|product/、docs/evie/、*.evie.test.*）取我方；
    · 身份文件取上游结构、把 evieIdentity 的常量引用贴回去，改完必须重跑守卫；
    · 上游文件里 1~2 行的底座钩子，以上游代码为主再把钩子贴回；
    · apps/mobile、apps/marketing、infra/relay 整块取上游。
  解决后 git add 再 git commit（merge 进行中不要 --abort 之后重试），然后重跑本脚本。
GUIDE
    exit 2
  fi
  echo "✓ 已把官方 $TAG 合进 weft/main"

  # 上游改了 Evie 替换或深度依赖的关键官方文件时，提示语义漂移风险。
  WATCHED_FILES=(
    apps/web/src/components/Sidebar.motion.ts
    apps/web/src/components/chat/ThreadDetailsUsage.tsx
    apps/web/src/components/chat/ComposerBannerStack.tsx
    apps/web/src/components/chat/UsageLimitRecoveryBanner.tsx
  )
  DRIFT="$(git diff --name-only "$TAG^..$TAG" -- "${WATCHED_FILES[@]}" || true)"
  if [[ -n "$DRIFT" ]]; then
    echo
    echo "⚠ 上游这次改动了 Evie 替换/依赖的官方文件，检查是否需要同步逻辑："
    printf '  - %s\n' $DRIFT
  fi
fi

# 合并最容易把身份悄悄改回官方，先跑这条（只读、几秒钟）。
node scripts/check-evie-identity.ts
# Evie 自己的回归用例：命名 *.evie.test.*，上游删改 *.test.ts 不受影响。
vp test run .evie.test

[[ "$BUILD" -eq 0 ]] && exit 0
exec "$REPO/weft/build.sh"
