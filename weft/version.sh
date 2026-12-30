# Weft：本机打包（weft/build.sh）、每日自动发布（weft/publish.sh）和 CI 发布（evie-release.yml）共用的版本与官方 tag 规则。
# 两边各算各的时候，本机包取 package.json 的 0.1.12，CI 取官方 tag 的 0.1.13，
# 结果刚装好的本机包永远显示“有更新”。统一成：
#   <最新官方 nightly tag 的主版本>-nightly.<UTC 日期>.<当天 UTC 第几秒>
# 谁后打包谁的版本号大，本机包和 CI 包可以直接比较新旧。

# 固定 HTTP/1.1 并带重试，避开 macOS LibreSSL HTTP/2 连接 github.com 偶发 SSL_ERROR_SYSCALL。
weft_git_retry() {
  local attempt=1
  local max_attempts=3
  while [[ "$attempt" -le "$max_attempts" ]]; do
    if git -c http.version=HTTP/1.1 "$@"; then
      return 0
    fi
    if [[ "$attempt" -lt "$max_attempts" ]]; then
      local delay=$((attempt * 3))
      echo "  ⚠ git $* 第 ${attempt}/${max_attempts} 次失败，${delay}s 后重试..." >&2
      sleep "$delay"
    fi
    attempt=$((attempt + 1))
  done
  return 1
}

# 直接从远端 upstream 查询最新官方 nightly tag，避免被本地 5 位秒数结尾的 Evie 发布 tag 掩盖。
weft_latest_remote_official_tag() {
  local remote="${1:-upstream}"
  local raw
  raw="$(weft_git_retry ls-remote --tags "$remote" 'refs/tags/v*-nightly.*')" || return 1
  printf '%s\n' "$raw" \
    | awk '{print $2}' \
    | sed -E 's|^refs/tags/||; s|\^\{\}$||' \
    | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+-nightly\.[0-9]{8}\.[0-9]+$' \
    | sort -u -V \
    | tail -1
}

# 解析指定提交实际合入的最新官方 T3 Code nightly tag（优先读 Merge official 提交记录，避免命中 Evie 自身发布 tag）。
weft_current_official_tag() {
  local rev="${1:-HEAD}"
  local subject tag
  subject="$(git log --first-parent --grep='^Merge official v[0-9]' -n 1 --format=%s "$rev" 2>/dev/null || true)"
  if [[ -n "$subject" ]]; then
    tag="$(printf '%s\n' "$subject" | sed -En 's/^Merge official (v[0-9]+\.[0-9]+\.[0-9]+-nightly\.[0-9]{8}\.[0-9]+).*/\1/p')"
    if [[ -n "$tag" ]]; then
      echo "$tag"
      return 0
    fi
  fi
  git describe --tags --abbrev=0 --match 'v*-nightly.*' "$rev" 2>/dev/null || true
}

# 用法：weft_nightly_version [tag]；不传 tag 时优先取当前 HEAD 已合入的官方 tag，再回退到本地最新 tag。
weft_nightly_version() {
  local tag="${1:-}"
  [[ -n "$tag" ]] || tag="$(weft_current_official_tag HEAD)"
  [[ -n "$tag" ]] || tag="$(git tag -l 'v*-nightly.*' --sort=-v:refname | sed -n '1p')"
  [[ -n "$tag" ]] || { echo "✗ 找不到 v*-nightly.* tag，无法确定版本号（先 git fetch upstream 的 tag）" >&2; return 1; }
  local core="${tag#v}"
  core="${core%%-*}"
  local h m s
  read -r h m s < <(date -u '+%H %M %S')
  # 秒数不带前导 0：semver 的数字段不允许以 0 开头。
  echo "${core}-nightly.$(date -u +%Y%m%d).$((10#$h * 3600 + 10#$m * 60 + 10#$s))"
}
