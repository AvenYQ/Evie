#!/usr/bin/env bash
# Evie：把最新的官方 nightly tag 合进 evie/main，跑身份守卫与 Evie 测试，然后打包安装。
# 和 .github/workflows/evie-release.yml 走同一条路（git merge --no-edit <tag>），本地跑一遍
# 就能提前撞出 CI 会撞的冲突，而不是等它开 Issue。
#   ./weft/sync.sh                 合最新 v*-nightly.* tag + 打包 + 安装
#   ./weft/sync.sh v0.1.14-nightly.20261127.1   合指定 tag
#   ./weft/sync.sh --no-build      只同步、跑守卫和测试，不打包
#   ./weft/sync.sh --no-build <tag>
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
BRANCH="${EVIE_SYNC_BRANCH:-evie/main}"
RESET_FROM_ORIGIN="${EVIE_SYNC_RESET_FROM_ORIGIN:-0}"
APP_NAME="Evie"
cd "$REPO"
export PATH="$REPO/node_modules/.bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
unset ELECTRON_RUN_AS_NODE
source "$REPO/weft/version.sh"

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

if [[ -e "$(git rev-parse --git-path MERGE_HEAD)" ]]; then
  echo "✗ 上一个合并还没结束（MERGE_HEAD 还在）：先 git commit 结束它，或 git merge --abort 放弃。" >&2
  exit 1
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo "✗ 有未提交的改动，先提交或 stash 再同步。" >&2
  git status --short >&2
  exit 1
fi

git remote get-url upstream >/dev/null 2>&1 \
  || { echo "✗ 没有 upstream remote：git remote add upstream https://github.com/pingdotgg/t3code.git" >&2; exit 1; }

# 先和远端 origin/evie/main 对齐：隔离发布工作树直接重置到 origin/evie/main，普通工作区落后就快进、分叉就失败。
if ! weft_git_retry fetch -q origin evie/main; then
  echo "✗ git fetch origin 失败（网络或权限？）。修好后重跑。" >&2
  exit 1
fi

if [[ "$RESET_FROM_ORIGIN" == "1" ]]; then
  git checkout -q -B "$BRANCH" origin/evie/main
else
  git switch -q "$BRANCH"
  if git rev-parse -q --verify "refs/remotes/origin/${BRANCH}" >/dev/null; then
    if ! git merge --ff-only "origin/${BRANCH}"; then
      echo "✗ 本地 ${BRANCH} 和 origin/${BRANCH} 分叉了，不能快进。" >&2
      echo "  先确认本地没有未推送的提交（git log origin/${BRANCH}..HEAD），再重跑。" >&2
      exit 1
    fi
  else
    echo "! origin 上没有 ${BRANCH}，跳过快进（首次同步？）。" >&2
  fi
fi

# 直接查询 upstream 远端最新官方 nightly tag 并只拉该单个 tag，避免：
# 1) 本地 5 位秒数结尾的 Evie 发布 tag 掩盖 4 位构建号结尾的官方 tag；
# 2) 拉取全量历史 tag（>1GB）导致超时或 LibreSSL HTTP/2 断连。
if [[ -z "$TAG" ]]; then
  if ! TAG="$(weft_latest_remote_official_tag upstream)"; then
    echo "✗ 查询 upstream 最新 v*-nightly.* tag 失败（网络或权限？）。修好后重跑。" >&2
    exit 1
  fi
fi
[[ -n "$TAG" ]] || { echo "✗ 在 upstream 上找不到 v*-nightly.* tag。" >&2; exit 1; }

if ! weft_git_retry fetch -q --no-tags upstream "refs/tags/${TAG}:refs/tags/${TAG}"; then
  echo "✗ 从 upstream 拉取 tag ${TAG} 失败（网络或权限？）。修好后重跑。" >&2
  exit 1
fi
git rev-parse -q --verify "refs/tags/$TAG" >/dev/null \
  || { echo "✗ 本地没有 tag ${TAG}：先 git fetch upstream 'refs/tags/${TAG}:refs/tags/${TAG}'。" >&2; exit 1; }

NEED_INSTALL=0
[[ -d "$REPO/node_modules" ]] || NEED_INSTALL=1

if git merge-base --is-ancestor "$TAG" HEAD; then
  echo "✓ ${BRANCH} 已经包含 ${TAG}，不需要合并。"
else
  # 出问题时可 git reset --hard weft/backup-before-sync 回到合并前。
  git tag -f weft/backup-before-sync >/dev/null
  # 合并前记下共同祖先：语义漂移要对比「这轮新进的部分」，而不是 tag 自己的最后一个提交。
  MERGE_BASE="$(git merge-base HEAD "$TAG")"
  PREV_OFFICIAL="$(weft_current_official_tag HEAD || echo 未知)"
  echo "官方：${PREV_OFFICIAL} → $TAG"
  # 和 CI 一致：merge，不 rebase。rebase 会让每次同步都重写 Evie 的提交号，
  # 且冲突一条条落在每个提交上；merge 只在合并点处理一次。
  if ! git merge --no-edit -m "Merge official ${TAG} into Evie" "$TAG"; then
    echo
    echo "✗ 和官方 ${TAG} 冲突了。冲突文件："
    git diff --name-only --diff-filter=U
    cat <<'GUIDE'
  按 Evie 冲突策略处理（由 check-evie-identity / check-evie-governance 校验）：
    · Evie 自有目录（weft/、apps/*/src/weft|product/、packages/tasks-*、*.evie.test.*）取我方；
    · 身份文件取上游结构、把 evieIdentity 的常量引用贴回去，改完必须重跑守卫；
    · 上游文件里 1~2 行的底座钩子，以上游代码为主再把钩子贴回；
    · apps/mobile、apps/marketing、infra/relay 整块取上游。
  解决后 git add 再 git commit（merge 进行中不要 --abort 之后重试），然后重跑本脚本。
GUIDE
    exit 2
  fi
  echo "✓ 已把官方 $TAG 合进 ${BRANCH}"

  if [[ -n "$(git diff --name-only "$MERGE_BASE..HEAD" -- pnpm-lock.yaml package.json '**/package.json' || true)" ]]; then
    NEED_INSTALL=1
  fi

  # 上游改了 Evie 替换或深度依赖的关键官方文件时，提示语义漂移风险。
  WATCHED_FILES=(
    apps/web/src/components/Sidebar.motion.ts
    apps/web/src/components/chat/ThreadDetailsUsage.tsx
    apps/web/src/components/chat/ComposerBannerStack.tsx
    apps/web/src/components/chat/UsageLimitRecoveryBanner.tsx
  )
  DRIFT="$(git diff --name-only "$MERGE_BASE..$TAG" -- "${WATCHED_FILES[@]}" || true)"
  if [[ -n "$DRIFT" ]]; then
    echo
    echo "⚠ 上游这次改动了 Evie 替换/依赖的官方文件，检查是否需要同步逻辑："
    printf '  - %s\n' $DRIFT
  fi
fi

if [[ "$NEED_INSTALL" -eq 1 ]]; then
  echo "==> 同步依赖（pnpm install --frozen-lockfile）"
  pnpm install --frozen-lockfile
fi

# 合并最容易把身份悄悄改回官方，先跑这条（只读、几秒钟）。
node scripts/check-evie-identity.ts
# Evie 自己的回归用例：命名 *.evie.test.*，上游删改 *.test.ts 不受影响。
vp test run .evie.test

[[ "$BUILD" -eq 0 ]] && exit 0
exec "$REPO/weft/build.sh"
