#!/usr/bin/env bash
# Evie 每日发布（launchd 每天 04:40 调用）：
# 在独立隔离 worktree（../evie-daily-publish）里同步官方、验证、打包并发布，
# 避免主开发工作区存在临时草稿文件时拖垮凌晨自动同步。
set -uo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
WORKTREE="${EVIE_DAILY_WORKTREE:-$(dirname "$REPO")/evie-daily-publish}"
DAILY_BRANCH="evie/daily-publish"
LOG_DIR="$HOME/Library/Logs/Evie"
LOG="$LOG_DIR/publish.log"
STATUS_FILE="$LOG_DIR/last-daily-status.json"
mkdir -p "$LOG_DIR"

export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
unset ELECTRON_RUN_AS_NODE
source "$REPO/weft/version.sh"

RUN_AT="$(date '+%Y-%m-%d %H:%M:%S')"
CONFLICT_FILES=""

run_daily() {
  echo
  echo "===== ${RUN_AT} ====="
  cd "$REPO"

  if ! weft_git_retry fetch -q origin evie/main; then
    echo "✗ 拉取 origin/evie/main 失败（网络或权限？）。" >&2
    return 1
  fi

  # 准备隔离发布工作树：始终从干净的 origin/evie/main 开始，不干扰主工作区未提交文件。
  if [[ -d "$WORKTREE/.git" || -f "$WORKTREE/.git" ]]; then
    if (cd "$WORKTREE" && [[ -e "$(git rev-parse --git-path MERGE_HEAD)" ]]); then
      git -C "$WORKTREE" merge --abort 2>/dev/null || true
    fi
    git -C "$WORKTREE" reset --hard -q HEAD || return 1
    git -C "$WORKTREE" clean -fd -q || return 1
    git -C "$WORKTREE" checkout -q -B "$DAILY_BRANCH" origin/evie/main || return 1
  else
    rm -rf "$WORKTREE"
    git worktree prune 2>/dev/null || true
    git worktree add -q -B "$DAILY_BRANCH" "$WORKTREE" origin/evie/main || return 1
  fi

  local rc=0
  EVIE_SYNC_BRANCH="$DAILY_BRANCH" EVIE_SYNC_RESET_FROM_ORIGIN=1 \
    "$WORKTREE/weft/publish.sh" --allow-unmerged || rc=$?

  if [[ "$rc" -eq 2 ]]; then
    CONFLICT_FILES="$(git -C "$WORKTREE" diff --name-only --diff-filter=U 2>/dev/null || true)"
    # 清理冲突现场，防止次日 04:40 被残留的 MERGE_HEAD 卡死。
    git -C "$WORKTREE" merge --abort 2>/dev/null || true
  fi

  # 发布成功且主工作区正好干净在 evie/main 时，顺手快进主工作区；主工作区有改动时绝不碰它。
  if [[ "$rc" -eq 0 ]]; then
    weft_git_retry fetch -q origin evie/main >/dev/null 2>&1 || true
    if [[ "$(git -C "$REPO" branch --show-current 2>/dev/null || true)" == "evie/main" ]] \
      && [[ -z "$(git -C "$REPO" status --porcelain 2>/dev/null || true)" ]]; then
      git -C "$REPO" merge --ff-only -q origin/evie/main 2>/dev/null || true
    fi
  fi

  return "$rc"
}

run_daily >>"$LOG" 2>&1
status=$?

HEAD_SHA="$(git -C "$WORKTREE" rev-parse --short HEAD 2>/dev/null || git -C "$REPO" rev-parse --short HEAD 2>/dev/null || echo "")"
OFFICIAL_TAG="$(cd "$WORKTREE" 2>/dev/null && weft_current_official_tag HEAD || true)"
python3 - "$STATUS_FILE" "$RUN_AT" "$status" "$HEAD_SHA" "$OFFICIAL_TAG" "$CONFLICT_FILES" <<'PY' 2>/dev/null || true
import json, sys
path, run_at, status, head_sha, official_tag, conflicts = sys.argv[1:7]
data = {
    "runAt": run_at,
    "exitCode": int(status),
    "head": head_sha,
    "officialTag": official_tag,
    "conflictFiles": [line for line in conflicts.splitlines() if line.strip()],
}
with open(path, "w", encoding="utf-8") as f:
    json.dump(data, f, ensure_ascii=False, indent=2)
PY

if [[ "$status" -ne 0 ]]; then
  reason="退出码 $status"
  [[ "$status" -eq 2 ]] && reason="合并官方时有冲突"
  /usr/bin/osascript -e "display notification \"${reason}，详情见 ~/Library/Logs/Evie/publish.log\" with title \"Evie 每日发布失败\"" || true
fi
exit "$status"
