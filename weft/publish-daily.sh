#!/usr/bin/env bash
# Evie 每日发布（launchd 每天 04:40 调用）：跑 weft/publish.sh，结果写日志，失败时弹系统通知。
set -uo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
LOG_DIR="$HOME/Library/Logs/Evie"
LOG="$LOG_DIR/publish.log"
mkdir -p "$LOG_DIR"

{
  echo
  echo "===== $(date '+%Y-%m-%d %H:%M:%S') ====="
  "$REPO/weft/publish.sh" --allow-unmerged
} >>"$LOG" 2>&1
status=$?

if [[ "$status" -ne 0 ]]; then
  reason="退出码 $status"
  [[ "$status" -eq 2 ]] && reason="合并官方时有冲突"
  /usr/bin/osascript -e "display notification \"${reason}，详情见 ~/Library/Logs/Evie/publish.log\" with title \"Evie 每日发布失败\"" || true
fi
exit "$status"
