#!/usr/bin/env bash
# Evie macOS 本地代码签名工具：
# 用一张本机长期有效的自签 Code Signing 证书给 Evie.app 签名，使 Designated Requirement
# 固定在证书指纹上而不是每次编译都会变的 cdhash，从而在自动更新后保留 TCC 权限（文件夹、录屏等）
# 和钥匙串（evie Safe Storage）访问授权。
#
# 用法：
#   local-signing.sh setup [--force]                  创建并信任本机签名证书（幂等）
#   local-signing.sh sign [--optional] [--after-quit] [app_path]
#                                                     给指定 .app 签名（默认 /Applications/Evie.app）
#   local-signing.sh status [app_path]                查看证书与当前 App 签名状态
set -euo pipefail

SIGN_DIR="${EVIE_LOCAL_SIGNING_DIR:-$HOME/.evie/signing}"
KEYCHAIN="$SIGN_DIR/codesign.keychain-db"
PASS_FILE="$SIGN_DIR/keychain-pass"
CERT_FILE="$SIGN_DIR/evie-local-signing.cer"
IDENTITY="${EVIE_LOCAL_SIGNING_IDENTITY:-Evie Local Signing}"
DEFAULT_APP="/Applications/Evie.app"

SELF_PATH="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"

find_identity() {
  local hash=""
  if [[ -f "$KEYCHAIN" && -f "$PASS_FILE" ]]; then
    /usr/bin/security unlock-keychain -p "$(cat "$PASS_FILE")" "$KEYCHAIN" >/dev/null 2>&1 || true
    hash="$(
      /usr/bin/security find-identity -v -p codesigning "$KEYCHAIN" 2>/dev/null \
        | /usr/bin/awk -v name="$IDENTITY" 'index($0, "\"" name "\"") && $2 ~ /^[0-9A-Fa-f]{40}$/ { print $2; exit }'
    )"
    if [[ -n "$hash" ]]; then
      printf '%s\t%s\n' "$hash" "$KEYCHAIN"
      return 0
    fi
  fi

  hash="$(
    /usr/bin/security find-identity -v -p codesigning 2>/dev/null \
      | /usr/bin/awk -v name="$IDENTITY" 'index($0, "\"" name "\"") && $2 ~ /^[0-9A-Fa-f]{40}$/ { print $2; exit }'
  )"
  if [[ -n "$hash" ]]; then
    printf '%s\t\n' "$hash"
    return 0
  fi

  return 1
}

running_pid_for_app() {
  local app_path="$1"
  local exec_name
  exec_name="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app_path/Contents/Info.plist" 2>/dev/null || true)"
  [[ -n "$exec_name" ]] || return 1
  local full_exec="$app_path/Contents/MacOS/$exec_name"
  local pid
  pid="$(/bin/ps -axo pid=,comm= | /usr/bin/awk -v target="$full_exec" '{ p=$1; $1=""; sub(/^ +/, ""); if ($0 == target) { print p; exit } }')"
  if [[ -n "$pid" ]]; then
    printf '%s\n' "$pid"
    return 0
  fi
  return 1
}

cmd_setup() {
  local force=0
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --force) force=1 ;;
      *) echo "✗ 未知参数：$1" >&2; exit 1 ;;
    esac
    shift
  done

  if [[ "$force" -eq 0 ]]; then
    local existing=""
    if existing="$(find_identity)"; then
      local hash="${existing%%$'\t'*}"
      echo "✓ 本机已存在有效的代码签名证书：${IDENTITY} (${hash})，保持不变以免重置系统权限。"
      echo "  如需强行重新生成，请显式传 --force。"
      return 0
    fi
  fi

  mkdir -p "$SIGN_DIR"
  chmod 700 "$SIGN_DIR"

  local tmpdir
  tmpdir="$(mktemp -d)"
  trap 'rm -rf "${tmpdir:-}"' EXIT

  cat > "$tmpdir/openssl.cnf" <<EOF
[req]
distinguished_name = dn
x509_extensions = v3_codesign
prompt = no

[dn]
CN = $IDENTITY
O = Evie Local

[v3_codesign]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
subjectKeyIdentifier = hash
EOF

  openssl req -x509 -newkey rsa:2048 -nodes \
    -keyout "$tmpdir/key.pem" \
    -out "$CERT_FILE" \
    -days 3650 \
    -config "$tmpdir/openssl.cnf"
  chmod 644 "$CERT_FILE"

  local p12_pass kc_pass
  p12_pass="$(openssl rand -hex 24)"
  kc_pass="$(openssl rand -hex 24)"

  if ! openssl pkcs12 -export -legacy \
    -inkey "$tmpdir/key.pem" \
    -in "$CERT_FILE" \
    -name "$IDENTITY" \
    -passout "pass:$p12_pass" \
    -out "$tmpdir/identity.p12" 2>/dev/null; then
    openssl pkcs12 -export \
      -certpbe PBE-SHA1-3DES -keypbe PBE-SHA1-3DES -macalg sha1 \
      -inkey "$tmpdir/key.pem" \
      -in "$CERT_FILE" \
      -name "$IDENTITY" \
      -passout "pass:$p12_pass" \
      -out "$tmpdir/identity.p12"
  fi

  rm -f "$KEYCHAIN"
  /usr/bin/security create-keychain -p "$kc_pass" "$KEYCHAIN"
  /usr/bin/security set-keychain-settings "$KEYCHAIN"
  /usr/bin/security unlock-keychain -p "$kc_pass" "$KEYCHAIN"
  /usr/bin/security import "$tmpdir/identity.p12" -k "$KEYCHAIN" -P "$p12_pass" -T /usr/bin/codesign
  /usr/bin/security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$kc_pass" "$KEYCHAIN" >/dev/null

  (
    umask 077
    printf '%s' "$kc_pass" > "$PASS_FILE"
  )
  chmod 600 "$PASS_FILE" "$KEYCHAIN"

  echo "将公钥证书写入系统钥匙串并信任代码签名（需要管理员密码）："
  sudo /usr/bin/security add-trusted-cert -d -r trustRoot -p codeSign -k /Library/Keychains/System.keychain "$CERT_FILE"

  local verified
  verified="$(find_identity)" || { echo "✗ 证书导入后未通过有效性校验" >&2; exit 1; }
  echo "✓ 本机代码签名证书已就绪：${IDENTITY} (${verified%%$'\t'*})"
}

sh_quote() {
  local s="$1"
  local sq="'\\''"
  printf "'%s'" "${s//\'/$sq}"
}

cmd_sign() {
  local optional=0
  local after_quit=0
  local app_path="$DEFAULT_APP"

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --optional) optional=1 ;;
      --after-quit) after_quit=1 ;;
      -*) echo "✗ 未知参数：$1" >&2; exit 1 ;;
      *) app_path="$1" ;;
    esac
    shift
  done

  if [[ ! -d "$app_path" ]]; then
    echo "✗ 找不到应用包：$app_path" >&2
    exit 1
  fi

  local found=""
  if ! found="$(find_identity)"; then
    if [[ "$optional" -eq 1 ]]; then
      echo "· 未检测到本机代码签名证书（${IDENTITY}），跳过本地重签。"
      return 0
    fi
    echo "✗ 未检测到有效的本机代码签名证书（${IDENTITY}），请先运行：${SELF_PATH} setup" >&2
    exit 1
  fi

  local hash="${found%%$'\t'*}"
  local kc="${found#*$'\t'}"

  local running_pid=""
  if running_pid="$(running_pid_for_app "$app_path")"; then
    if [[ "$after_quit" -eq 0 ]]; then
      echo "! ${app_path} 正在运行（PID ${running_pid}），不能原地重签。" >&2
      echo "  请先退出 Evie，或执行：${SELF_PATH} sign --after-quit \"${app_path}\"" >&2
      exit 3
    fi

    local log_file="$SIGN_DIR/resign.log"
    local helper
    helper="$(mktemp "${TMPDIR:-/tmp}/evie-resign.XXXXXX")"
    cat > "$helper" <<EOF
#!/bin/sh
exec >>$(sh_quote "$log_file") 2>&1
echo "\$(date) resign: waiting for PID $running_pid to exit"
i=0
while kill -0 $running_pid 2>/dev/null; do
  i=\$((i + 1))
  if [ "\$i" -gt 3000 ]; then
    echo "\$(date) resign: timed out waiting for PID $running_pid"
    rm -f $(sh_quote "$helper")
    exit 0
  fi
  sleep 0.2
done
$(sh_quote "$SELF_PATH") sign $(sh_quote "$app_path") && /usr/bin/open $(sh_quote "$app_path")
rm -f $(sh_quote "$helper")
EOF
    chmod 755 "$helper"
    nohup /bin/sh "$helper" >/dev/null 2>&1 &
    echo "✓ 已挂起后台重签任务（等待 PID ${running_pid} 退出）。"
    echo "  现在退出 Evie（Cmd+Q）即可自动重签并重新打开，日志见：${log_file}"
    return 0
  fi

  /usr/bin/xattr -dr com.apple.quarantine "$app_path" 2>/dev/null || true
  if [[ -n "$kc" ]]; then
    /usr/bin/codesign --force --deep --sign "$hash" --keychain "$kc" "$app_path"
  else
    /usr/bin/codesign --force --deep --sign "$hash" "$app_path"
  fi
  /usr/bin/codesign --verify --deep --strict "$app_path"
  /usr/bin/touch "$app_path" 2>/dev/null || true
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$app_path" 2>/dev/null || true

  local dr
  dr="$(/usr/bin/codesign -d -r - "$app_path" 2>&1 | grep 'designated =>' || true)"
  echo "✓ 已用 ${IDENTITY} (${hash}) 签名并校验通过：${app_path}"
  [[ -n "$dr" ]] && echo "  $dr"
}

cmd_status() {
  local app_path="${1:-$DEFAULT_APP}"
  local found=""
  local expected_hash=""
  if found="$(find_identity)"; then
    expected_hash="${found%%$'\t'*}"
    local kc="${found#*$'\t'}"
    echo "证书状态：有效（${IDENTITY}，SHA-1: ${expected_hash}，钥匙串: ${kc:-默认搜索列表}）"
  else
    echo "证书状态：未配置或未信任（期望：${IDENTITY}）"
  fi

  if [[ -d "$app_path" ]]; then
    echo "应用路径：$app_path"
    /usr/bin/codesign -dvvv "$app_path" 2>&1 | grep -E '^(Identifier|Signature|Authority|TeamIdentifier|CodeDirectory)=' || true
    local dr
    dr="$(/usr/bin/codesign -d -r - "$app_path" 2>&1 | grep 'designated =>' || true)"
    echo "指定要求：${dr:-（无）}"
    if [[ -n "$expected_hash" ]]; then
      local lower_hash
      lower_hash="$(printf '%s' "$expected_hash" | tr '[:upper:]' '[:lower:]')"
      if printf '%s' "$dr" | grep -qi "$lower_hash"; then
        echo "匹配结果：✓ 已使用本机固定证书签名"
      else
        echo "匹配结果：✗ 尚未用本机固定证书签名（退出 Evie 后运行 local-signing.sh sign 即可）"
      fi
    fi
  else
    echo "应用路径：未找到 $app_path"
  fi
}

case "${1:-}" in
  setup) shift; cmd_setup "$@" ;;
  sign) shift; cmd_sign "$@" ;;
  status) shift; cmd_status "$@" ;;
  *)
    echo "用法：$0 {setup [--force] | sign [--optional] [--after-quit] [app_path] | status [app_path]}" >&2
    exit 1
    ;;
esac
