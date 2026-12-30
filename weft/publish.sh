#!/usr/bin/env bash
# Evie：在本机（Mac mini）合并官方、跑发版检查、打包，并发布到 AvenYQ/Evie 的 Releases。
# 每台电脑（包括这台）都从 Releases 自动更新，所以这里只打包、不安装。
# 用法：weft/publish.sh                     合并官方并发布（有新提交才发；存在未合入本地分支会拦住提醒）
#       weft/publish.sh --no-sync           跳过合并官方，直接对当前 evie/main 跑全量门禁、打包并发布
#       weft/publish.sh --force             没有新提交也重新发布
#       weft/publish.sh --allow-unmerged    明确忽略未合入本地分支（每日定时同步用）
#       weft/publish.sh --resume-upload     复用当前 HEAD 已通过门禁打包出的 release-weft 产物续传发布
# 每日定时任务见 weft/publish-daily.sh 与 weft/launchd/app.evie.publish.plist。
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
RELEASE_REPO="AvenYQ/Evie"
TARGET_BRANCH="${EVIE_SYNC_BRANCH:-evie/main}"
OUT="$REPO/release-weft"
STAMP_FILE="$OUT/.evie-verified-head"
cd "$REPO"
export PATH="$REPO/node_modules/.bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
# Shells started from inside Evie inherit this; it turns the Electron build tools into plain Node.
unset ELECTRON_RUN_AS_NODE
source "$REPO/weft/version.sh"

FORCE=0
ALLOW_UNMERGED=0
NO_SYNC=0
RESUME_UPLOAD=0
for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    --allow-unmerged) ALLOW_UNMERGED=1 ;;
    --no-sync) NO_SYNC=1 ;;
    --resume-upload) RESUME_UPLOAD=1; NO_SYNC=1 ;;
    *) echo "✗ 未知参数：$arg" >&2; exit 1 ;;
  esac
done

# 0. 发版前检查是否存在尚未合入 evie/main 的本地分支，避免遗漏已做完的修复。
UNMERGED_BRANCHES="$(git branch --no-merged evie/main --format='%(refname:short) %(objectname:short) %(subject)' | grep -v '^evie/daily-publish ' || true)"
if [[ -n "$UNMERGED_BRANCHES" ]]; then
  if [[ "$ALLOW_UNMERGED" -eq 0 ]]; then
    echo "✗ 检测到尚未合入 evie/main 的本地分支（请先合入或清理过期分支，确认跳过请传 --allow-unmerged）：" >&2
    printf '  - %s\n' "$UNMERGED_BRANCHES" >&2
    exit 1
  fi
  echo "⚠ 存在未合入 evie/main 的本地分支（因 --allow-unmerged 继续）："
  printf '  - %s\n' "$UNMERGED_BRANCHES"
fi

# 1. 默认先合并官方最新 nightly；--no-sync 时校验工作区干净且位于目标分支。
if [[ "$NO_SYNC" -eq 0 ]]; then
  "$REPO/weft/sync.sh" --no-build
else
  if [[ -n "$(git status --porcelain)" ]]; then
    echo "✗ 有未提交的改动，先提交或清理后再发布。" >&2
    git status --short >&2
    exit 1
  fi
  git switch -q "$TARGET_BRANCH"
  [[ -d "$REPO/node_modules" ]] || pnpm install --frozen-lockfile
fi

# 2. 和上一次发布是同一个提交就不重复发。
HEAD_SHA="$(git rev-parse HEAD)"
LATEST_TARGET="$(gh release view -R "$RELEASE_REPO" --json targetCommitish -q .targetCommitish 2>/dev/null || true)"
if [[ "$FORCE" -eq 0 && "$LATEST_TARGET" == "$HEAD_SHA" ]]; then
  echo "✓ 自上次发布（$(git rev-parse --short HEAD)）以来没有新提交，不发布。"
  exit 0
fi

# 3-4. 统一发版门禁 + 打包（--resume-upload 仅允许复用同 HEAD 已验签打包好的产物）。
if [[ "$RESUME_UPLOAD" -eq 1 ]]; then
  if [[ ! -f "$STAMP_FILE" || "$(cat "$STAMP_FILE")" != "$HEAD_SHA" ]]; then
    echo "✗ --resume-upload 校验失败：release-weft 产物不是当前提交 ($HEAD_SHA) 跑完门禁生成的，请去掉 --resume-upload 重新执行。" >&2
    exit 1
  fi
  echo "==> 复用已验证构建产物 ($HEAD_SHA)，继续上传发布"
else
  "$REPO/weft/verify.sh"
  WEFT_SKIP_INSTALL=1 "$REPO/weft/build.sh"
  printf '%s\n' "$HEAD_SHA" > "$STAMP_FILE"
fi

ZIP="$(find "$OUT" -maxdepth 1 -name 'Evie-*-arm64.zip' | head -1)"
FEED="$(find "$OUT" -maxdepth 1 -name '*-mac.yml' | head -1)"
[[ -n "$ZIP" && -f "$ZIP.blockmap" && -n "$FEED" ]] \
  || { echo "✗ 打包产物不全（zip / blockmap / *-mac.yml）" >&2; exit 1; }
VERSION="$(basename "$ZIP" | sed -E 's/^Evie-(.*)-arm64\.zip$/\1/')"
TAG="v$VERSION"

file_size_bytes() {
  stat -f%z "$1" 2>/dev/null || stat -c%s "$1"
}

content_type_for() {
  case "$1" in
    *.zip) echo "application/zip" ;;
    *.yml|*.yaml) echo "text/yaml" ;;
    *) echo "application/octet-stream" ;;
  esac
}

# 5. 推送提交（固定 HTTP/1.1 + 3 次重试，避开 macOS LibreSSL HTTP/2 推包偶发 SSL_ERROR_SYSCALL），
#    再按「草稿创建 → HTTP/1.1 分步重试上传 → 完整性校验 → 原子公开」发布。
push_evie_main() {
  local attempt=1
  local max_attempts=3
  while [[ "${attempt}" -le "${max_attempts}" ]]; do
    if git -c http.version=HTTP/1.1 -c http.postBuffer=524288000 push origin "HEAD:evie/main"; then
      return 0
    fi
    if [[ "${attempt}" -lt "${max_attempts}" ]]; then
      local delay=$((attempt * 3))
      echo "  ⚠ git push 第 ${attempt}/${max_attempts} 次失败，${delay}s 后重试..." >&2
      sleep "${delay}"
    fi
    attempt=$((attempt + 1))
  done
  echo "✗ git push origin HEAD:evie/main 连续 ${max_attempts} 次失败，可稍后执行 weft/publish.sh --resume-upload 续传。" >&2
  return 1
}
push_evie_main
OFFICIAL="$(weft_current_official_tag HEAD || echo 未知)"
BUILD_HOST="$(scutil --get ComputerName 2>/dev/null || hostname -s || echo 本机)"
NOTES="$(printf '基于官方 T3 Code %s。\n\nEvie 提交：%s（在 %s 本地打包发布）' "$OFFICIAL" "$(git rev-parse --short HEAD)" "$BUILD_HOST")"
if [[ -n "${LATEST_TARGET:-}" ]] && git cat-file -e "${LATEST_TARGET}^{commit}" 2>/dev/null; then
  EVIE_CHANGES="$(git log --first-parent --no-merges -n 12 --format='- %s' "${LATEST_TARGET}..HEAD" || true)"
  if [[ -n "$EVIE_CHANGES" ]]; then
    NOTES="$(printf '%s\n\n### Evie 更新\n%s' "$NOTES" "$EVIE_CHANGES")"
  fi
  if [[ "$OFFICIAL" != "未知" ]] && git rev-parse -q --verify "refs/tags/${OFFICIAL}" >/dev/null; then
    UPSTREAM_FEATS="$(git log --no-merges --grep='^feat' -n 15 --format='- %s' "${LATEST_TARGET}..refs/tags/${OFFICIAL}" || true)"
    if [[ -n "$UPSTREAM_FEATS" ]]; then
      NOTES="$(printf '%s\n\n### 官方 T3 Code 新功能亮点（%s）\n%s' "$NOTES" "$OFFICIAL" "$UPSTREAM_FEATS")"
    fi
  fi
fi

# 检查是否已存在同名已公开 Release（防止误改历史版本）或可复用的草稿 Release。
# 注意：gh api 返回 404 时仍可能把错误 JSON 输出到 stdout，必须同时检查退出码与数字 id。
if EXISTING_PUBLISHED="$(gh api "repos/${RELEASE_REPO}/releases/tags/${TAG}" --jq '.id' 2>/dev/null)" \
  && [[ "${EXISTING_PUBLISHED}" =~ ^[0-9]+$ ]]; then
  echo "✗ Release ${TAG} 已公开存在（id=${EXISTING_PUBLISHED}），请勿覆盖已发布版本。" >&2
  exit 1
fi

RELEASE_ID=""
if RAW_DRAFT_ID="$(gh api "repos/${RELEASE_REPO}/releases?per_page=20" \
  --jq "[.[] | select(.draft == true and .tag_name == \"${TAG}\")][0].id // empty" 2>/dev/null)" \
  && [[ "${RAW_DRAFT_ID}" =~ ^[0-9]+$ ]]; then
  RELEASE_ID="${RAW_DRAFT_ID}"
fi

if [[ -z "${RELEASE_ID}" ]]; then
  gh release create "${TAG}" -R "${RELEASE_REPO}" --draft --target "${HEAD_SHA}" --title "Evie ${VERSION}" --notes "${NOTES}" >/dev/null
  for draft_attempt in 1 2 3; do
    RAW_DRAFT_ID="$(gh api "repos/${RELEASE_REPO}/releases?per_page=20" \
      --jq "[.[] | select(.draft == true and .tag_name == \"${TAG}\")][0].id // empty" 2>/dev/null || true)"
    if [[ "${RAW_DRAFT_ID}" =~ ^[0-9]+$ ]]; then
      RELEASE_ID="${RAW_DRAFT_ID}"
      break
    fi
    sleep $((draft_attempt * 2))
  done
  [[ -n "${RELEASE_ID}" ]] || { echo "✗ 创建草稿 Release ${TAG} 失败" >&2; exit 1; }
  echo "==> 已创建草稿 Release ${TAG} (id=${RELEASE_ID})"
else
  echo "==> 复用已有草稿 Release ${TAG} (id=${RELEASE_ID})"
fi

GH_TOKEN_VALUE="$(gh auth token)"
[[ -n "${GH_TOKEN_VALUE}" ]] || { echo "✗ 未检测到有效的 gh 登录凭据" >&2; exit 1; }

upload_release_asset() {
  local file_path="$1"
  local asset_name
  asset_name="$(basename "${file_path}")"
  local expected_size
  expected_size="$(file_size_bytes "${file_path}")"
  local mime
  mime="$(content_type_for "${asset_name}")"

  local existing_ok=""
  if existing_ok="$(gh api "repos/${RELEASE_REPO}/releases/${RELEASE_ID}/assets" \
    --jq "[.[] | select(.name == \"${asset_name}\" and .state == \"uploaded\" and .size == ${expected_size})][0].id // empty" 2>/dev/null)" \
    && [[ "${existing_ok}" =~ ^[0-9]+$ ]]; then
    echo "  ✓ 跳过已完整上传产物：${asset_name} (${expected_size} bytes)"
    return 0
  fi

  local attempt=1
  local max_attempts=3
  while [[ "${attempt}" -le "${max_attempts}" ]]; do
    # 清理残余的 starter 或大小不匹配的同名产物，避免 GitHub 返回 422 already_exists。
    local stale_ids=""
    if stale_ids="$(gh api "repos/${RELEASE_REPO}/releases/${RELEASE_ID}/assets" \
      --jq ".[] | select(.name == \"${asset_name}\") | .id" 2>/dev/null)"; then
      for aid in ${stale_ids}; do
        if [[ "${aid}" =~ ^[0-9]+$ ]]; then
          gh api -X DELETE "repos/${RELEASE_REPO}/releases/assets/${aid}" >/dev/null || true
        fi
      done
    fi

    local resp_file
    resp_file="$(mktemp -t evie-upload-resp.XXXXXX)"
    echo "  -> 上传 ${asset_name} (${expected_size} bytes，第 ${attempt}/${max_attempts} 次，HTTP/1.1)..."
    # 通过 stdin 传 Authorization header，避免 token 出现在进程命令行参数中。
    if curl --http1.1 --fail-with-body --silent --show-error \
      --connect-timeout 30 --speed-time 60 --speed-limit 10240 \
      -K - \
      -X POST "https://uploads.github.com/repos/${RELEASE_REPO}/releases/${RELEASE_ID}/assets?name=${asset_name}" \
      -H "Content-Type: ${mime}" \
      --data-binary "@${file_path}" \
      -o "${resp_file}" \
      -w "  ✓ HTTP %{http_code} · %{size_upload} bytes · %{time_total}s (avg %{speed_upload} B/s)\n" \
      <<< "header = \"Authorization: Bearer ${GH_TOKEN_VALUE}\""; then
      rm -f "${resp_file}"
      return 0
    fi
    echo "  ⚠ 上传 ${asset_name} 第 ${attempt} 次失败：$(head -c 240 "${resp_file}" 2>/dev/null || true)" >&2
    rm -f "${resp_file}"
    if [[ "${attempt}" -lt "${max_attempts}" ]]; then
      local delay=$((attempt * 5))
      echo "  … 等待 ${delay}s 后重试" >&2
      sleep "${delay}"
    fi
    attempt=$((attempt + 1))
  done
  echo "✗ 上传 ${asset_name} 连续 ${max_attempts} 次失败；草稿 Release ${TAG} 已保留，可稍后执行 weft/publish.sh --resume-upload 续传。" >&2
  return 1
}

# 小文件优先，大 zip 最后，任一步失败都不会公开残缺版本。
upload_release_asset "${FEED}"
upload_release_asset "${ZIP}.blockmap"
upload_release_asset "${ZIP}"

# 6. 公开前逐一核验远端 3 个资产均为 uploaded 且字节数与本地完全一致（不依赖外部 jq）。
for required_file in "${FEED}" "${ZIP}.blockmap" "${ZIP}"; do
  req_name="$(basename "${required_file}")"
  req_size="$(file_size_bytes "${required_file}")"
  verified_id=""
  if raw_verified="$(gh api "repos/${RELEASE_REPO}/releases/${RELEASE_ID}/assets" \
    --jq "[.[] | select(.name == \"${req_name}\" and .state == \"uploaded\" and .size == ${req_size})][0].id // empty" 2>/dev/null)" \
    && [[ "${raw_verified}" =~ ^[0-9]+$ ]]; then
    verified_id="${raw_verified}"
  fi
  if [[ -z "${verified_id}" ]]; then
    echo "✗ 发布前校验失败：远端缺失或大小不匹配 ${req_name} (期望 ${req_size} bytes)，草稿未公开。" >&2
    exit 1
  fi
done

gh api -X PATCH "repos/${RELEASE_REPO}/releases/${RELEASE_ID}" -F draft=false -f make_latest=true >/dev/null
echo "✓ 已发布 Evie ${VERSION} (https://github.com/${RELEASE_REPO}/releases/tag/${TAG})"
