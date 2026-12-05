#!/usr/bin/env bash
# Evie macOS 本地代码签名工具：
# 优先使用带真实 TeamIdentifier 的 Apple 签名证书（Developer ID Application 或免费 Xcode
# Apple Development），使 TCC（文件夹、录屏等）和钥匙串 partition_id（teamid:...）在自动更新后
# 全部持久保留；若未配置 Apple 证书，可回退到本机自签证书（Evie Local Signing，可保留 TCC 权限）。
#
# 用法：
#   local-signing.sh use-apple                        检测并固定本机 Apple Development / Developer ID 证书（自动补装 Xcode WWDR G3）
#   local-signing.sh setup [--force]                  优先启用已有 Apple 证书，否则创建并信任本机自签证书（幂等）
#   local-signing.sh sign [--optional] [--after-quit] [app_path]
#                                                     给指定 .app 签名（默认 /Applications/Evie.app）
#   local-signing.sh status [app_path]                查看证书、TeamIdentifier 与当前 App 签名状态
set -euo pipefail

SIGN_DIR="${EVIE_LOCAL_SIGNING_DIR:-$HOME/.evie/signing}"
KEYCHAIN="$SIGN_DIR/codesign.keychain-db"
PASS_FILE="$SIGN_DIR/keychain-pass"
CERT_FILE="$SIGN_DIR/evie-local-signing.cer"
IDENTITY_FILE="$SIGN_DIR/identity"
DEFAULT_SELF_SIGNED_IDENTITY="Evie Local Signing"
EXPLICIT_IDENTITY="${EVIE_LOCAL_SIGNING_IDENTITY:-}"
DEFAULT_APP="/Applications/Evie.app"

SELF_PATH="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"

sh_quote() {
  local s="$1"
  local sq="'\\''"
  printf "'%s'" "${s//\'/$sq}"
}

pick_identity_line() {
  local target="$1"
  local mode="$2"
  /usr/bin/awk -v target="$target" -v mode="$mode" '
    $2 ~ /^[0-9A-Fa-f]{40}$/ {
      if (mode == "exact" && (toupper($2) == toupper(target) || index($0, "\"" target "\""))) {
        hash = $2
        sub(/^[^"]*"/, "")
        sub(/"[^"]*$/, "")
        print hash "\t" $0
        exit
      }
      if (mode == "prefix" && index($0, "\"" target)) {
        hash = $2
        sub(/^[^"]*"/, "")
        sub(/"[^"]*$/, "")
        print hash "\t" $0
        exit
      }
    }
  '
}

ensure_wwdr_g3() {
  local wwdr_cer="/Applications/Xcode.app/Contents/SharedFrameworks/DVTFoundation.framework/Versions/A/Resources/AppleWWDRCA-2030.cer"
  [[ -f "$wwdr_cer" ]] || return 0
  # Only import if there is an Apple Development / Developer ID identity present but not yet valid.
  local valid_apple=""
  valid_apple="$(
    /usr/bin/security find-identity -v -p codesigning 2>/dev/null \
      | pick_identity_line "Apple Development:" prefix || true
  )"
  [[ -z "$valid_apple" ]] || return 0

  local raw_apple=""
  raw_apple="$(
    /usr/bin/security find-identity -p codesigning 2>/dev/null \
      | pick_identity_line "Apple Development:" prefix || true
  )"
  [[ -n "$raw_apple" ]] || return 0

  /usr/bin/security add-certificates -k "$HOME/Library/Keychains/login.keychain-db" "$wwdr_cer" >/dev/null 2>&1 || true
}

# Prints "<sha1>\t<cn>\t<keychain_or_empty>"
find_identity() {
  local picked=""
  local pin=""

  if [[ -f "$KEYCHAIN" && -f "$PASS_FILE" ]]; then
    /usr/bin/security unlock-keychain -p "$(cat "$PASS_FILE")" "$KEYCHAIN" >/dev/null 2>&1 || true
  fi

  if [[ -n "$EXPLICIT_IDENTITY" ]]; then
    picked="$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | pick_identity_line "$EXPLICIT_IDENTITY" exact || true)"
    if [[ -n "$picked" ]]; then
      printf '%s\t\n' "$picked"
      return 0
    fi
    if [[ -f "$KEYCHAIN" ]]; then
      picked="$(/usr/bin/security find-identity -v -p codesigning "$KEYCHAIN" 2>/dev/null | pick_identity_line "$EXPLICIT_IDENTITY" exact || true)"
      if [[ -n "$picked" ]]; then
        printf '%s\t%s\n' "$picked" "$KEYCHAIN"
        return 0
      fi
    fi
    return 1
  fi

  if [[ -f "$IDENTITY_FILE" ]]; then
    pin="$(/usr/bin/awk 'NF { gsub(/^[[:space:]]+|[[:space:]]+$/, ""); print; exit }' "$IDENTITY_FILE" 2>/dev/null || true)"
  fi

  if [[ -n "$pin" ]]; then
    picked="$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | pick_identity_line "$pin" exact || true)"
    if [[ -n "$picked" ]]; then
      printf '%s\t\n' "$picked"
      return 0
    fi
    if [[ -f "$KEYCHAIN" ]]; then
      picked="$(/usr/bin/security find-identity -v -p codesigning "$KEYCHAIN" 2>/dev/null | pick_identity_line "$pin" exact || true)"
      if [[ -n "$picked" ]]; then
        printf '%s\t%s\n' "$picked" "$KEYCHAIN"
        return 0
      fi
    fi
  fi

  picked="$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | pick_identity_line "Developer ID Application:" prefix || true)"
  if [[ -n "$picked" ]]; then
    printf '%s\t\n' "$picked"
    return 0
  fi

  picked="$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | pick_identity_line "Apple Development:" prefix || true)"
  if [[ -n "$picked" ]]; then
    printf '%s\t\n' "$picked"
    return 0
  fi

  if [[ -f "$KEYCHAIN" ]]; then
    picked="$(/usr/bin/security find-identity -v -p codesigning "$KEYCHAIN" 2>/dev/null | pick_identity_line "$DEFAULT_SELF_SIGNED_IDENTITY" exact || true)"
    if [[ -n "$picked" ]]; then
      printf '%s\t%s\n' "$picked" "$KEYCHAIN"
      return 0
    fi
  fi

  picked="$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | pick_identity_line "$DEFAULT_SELF_SIGNED_IDENTITY" exact || true)"
  if [[ -n "$picked" ]]; then
    printf '%s\t\n' "$picked"
    return 0
  fi

  return 1
}

cert_team_id() {
  local cn="$1"
  local kc="${2:-}"
  local pem=""
  if [[ -n "$kc" ]]; then
    pem="$(/usr/bin/security find-certificate -c "$cn" -p "$kc" 2>/dev/null || true)"
  else
    pem="$(/usr/bin/security find-certificate -c "$cn" -p 2>/dev/null || true)"
  fi
  [[ -n "$pem" ]] || return 0
  printf '%s\n' "$pem" | /usr/bin/openssl x509 -noout -subject 2>/dev/null \
    | /usr/bin/sed -nE 's/.*OU=([A-Z0-9]{10})([^A-Z0-9]|$).*/\1/p' | head -1 || true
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

cmd_use_apple() {
  ensure_wwdr_g3

  local picked=""
  picked="$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | pick_identity_line "Developer ID Application:" prefix || true)"
  if [[ -z "$picked" ]]; then
    picked="$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | pick_identity_line "Apple Development:" prefix || true)"
  fi
  if [[ -z "$picked" ]]; then
    echo "✗ 未检测到有效的 Developer ID Application 或 Apple Development 证书。" >&2
    echo "  请在 Xcode → Settings → Accounts 登录免费 Apple ID → Manage Certificates → + → Apple Development，然后重新运行。" >&2
    exit 1
  fi

  local hash="${picked%%$'\t'*}"
  local cn="${picked#*$'\t'}"
  local team_id
  team_id="$(cert_team_id "$cn")"

  mkdir -p "$SIGN_DIR"
  chmod 700 "$SIGN_DIR"
  printf '%s\n' "$cn" > "$IDENTITY_FILE"
  chmod 644 "$IDENTITY_FILE"

  echo "✓ 已固定使用 Apple 签名证书：${cn}"
  echo "  SHA-1: ${hash}${team_id:+  TeamIdentifier: ${team_id}}"
  echo "  配置文件：${IDENTITY_FILE}"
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

  ensure_wwdr_g3

  if [[ "$force" -eq 0 ]]; then
    local apple_picked=""
    apple_picked="$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | pick_identity_line "Developer ID Application:" prefix || true)"
    if [[ -z "$apple_picked" ]]; then
      apple_picked="$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | pick_identity_line "Apple Development:" prefix || true)"
    fi
    if [[ -n "$apple_picked" ]]; then
      cmd_use_apple
      return 0
    fi

    local existing=""
    if existing="$(find_identity)"; then
      local hash="${existing%%$'\t'*}"
      local rest="${existing#*$'\t'}"
      local cn="${rest%%$'\t'*}"
      echo "✓ 本机已存在有效的代码签名证书：${cn} (${hash})，保持不变以免重置系统权限。"
      echo "  如需强行重新生成自签证书，请显式传 --force；若要升级到带 TeamIdentifier 的免费 Apple Development 证书，在 Xcode 生成后运行：${SELF_PATH} use-apple"
      return 0
    fi
  fi

  local self_id="${EXPLICIT_IDENTITY:-$DEFAULT_SELF_SIGNED_IDENTITY}"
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
CN = $self_id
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
    -name "$self_id" \
    -passout "pass:$p12_pass" \
    -out "$tmpdir/identity.p12" 2>/dev/null; then
    openssl pkcs12 -export \
      -certpbe PBE-SHA1-3DES -keypbe PBE-SHA1-3DES -macalg sha1 \
      -inkey "$tmpdir/key.pem" \
      -in "$CERT_FILE" \
      -name "$self_id" \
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
  echo "✓ 本机自签证书已就绪：${self_id} (${verified%%$'\t'*})"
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

  ensure_wwdr_g3

  local found=""
  if ! found="$(find_identity)"; then
    if [[ "$optional" -eq 1 ]]; then
      echo "· 未检测到本机代码签名证书，跳过本地重签。"
      return 0
    fi
    echo "✗ 未检测到有效的本机代码签名证书，请先运行：${SELF_PATH} setup" >&2
    exit 1
  fi

  local hash="${found%%$'\t'*}"
  local rest="${found#*$'\t'}"
  local cn="${rest%%$'\t'*}"
  local kc="${rest#*$'\t'}"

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

  /usr/bin/xattr -cr "$app_path" 2>/dev/null || /usr/bin/xattr -dr com.apple.quarantine "$app_path" 2>/dev/null || true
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
  echo "✓ 已用 ${cn} (${hash}) 签名并校验通过：${app_path}"
  [[ -n "$dr" ]] && echo "  $dr"
}

cmd_status() {
  local app_path="${1:-$DEFAULT_APP}"
  ensure_wwdr_g3

  local found=""
  local expected_hash=""
  local expected_cn=""
  local expected_kc=""
  local team_id=""
  if found="$(find_identity)"; then
    expected_hash="${found%%$'\t'*}"
    local rest="${found#*$'\t'}"
    expected_cn="${rest%%$'\t'*}"
    expected_kc="${rest#*$'\t'}"
    team_id="$(cert_team_id "$expected_cn" "$expected_kc")"
    echo "证书状态：有效（${expected_cn}，SHA-1: ${expected_hash}，钥匙串: ${expected_kc:-默认搜索列表}）"
    if [[ -n "$team_id" ]]; then
      echo "团队标识：${team_id}（✓ 钥匙串 partition_id 可固定为 teamid:${team_id}，更新不再弹钥匙串密码）"
    else
      echo "团队标识：无（⚠ 自签证书可保留文件夹/录屏权限，但钥匙串 partition_id 仍按 cdhash 校验）"
    fi
  else
    echo "证书状态：未配置或未信任"
  fi

  if [[ -d "$app_path" ]]; then
    echo "应用路径：$app_path"
    local sig_info
    sig_info="$(/usr/bin/codesign -dvvv "$app_path" 2>&1 || true)"
    printf '%s\n' "$sig_info" | grep -E '^(Identifier|Signature|Authority|TeamIdentifier)=' || true
    local dr
    dr="$(/usr/bin/codesign -d -r - "$app_path" 2>&1 | grep 'designated =>' || true)"
    echo "指定要求：${dr:-（无）}"
    if [[ -n "$expected_cn" ]]; then
      local app_authority
      app_authority="$(printf '%s\n' "$sig_info" | /usr/bin/awk -F= '/^Authority=/{print $2; exit}')"
      if [[ "$app_authority" == "$expected_cn" ]]; then
        echo "匹配结果：✓ 已使用当前选定证书签名"
      else
        echo "匹配结果：✗ 当前应用签名（${app_authority:-adhoc}）与本机首选证书不一致（退出 Evie 后运行 local-signing.sh sign 即可切换）"
      fi
    fi
  else
    echo "应用路径：未找到 $app_path"
  fi
}

case "${1:-}" in
  use-apple) shift; cmd_use_apple "$@" ;;
  setup) shift; cmd_setup "$@" ;;
  sign) shift; cmd_sign "$@" ;;
  status) shift; cmd_status "$@" ;;
  *)
    echo "用法：$0 {use-apple | setup [--force] | sign [--optional] [--after-quit] [app_path] | status [app_path]}" >&2
    exit 1
    ;;
esac
