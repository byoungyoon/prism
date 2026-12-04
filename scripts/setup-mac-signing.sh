#!/usr/bin/env bash
# 맥 업데이트 때 권한을 다시 묻지 않게: '고정 서명 인증서'를 만들어 GitHub 비밀값으로 넣는다.
# 맥 터미널에서 저장소 폴더로 가서 한 줄:
#
#   bash scripts/setup-mac-signing.sh
#
# 하는 일
#   1. 자체 서명 코드서명 인증서를 만든다 (Apple 개발자 계정 필요 없음, 20년짜리)
#      → ~/Prism-signing/ 에 cert.p12(인증서+개인키)와 password.txt(무작위 비밀번호)
#   2. gh secret set 으로 이 저장소에 세 비밀값을 넣는다
#      MACOS_CERTIFICATE · MACOS_CERTIFICATE_PASSWORD · MACOS_SIGNING_IDENTITY
#   이후 배포(release.yml)는 Prism·Prism Slides 맥 빌드를 모두 이 인증서로 서명한다.
#
# 이미 ~/Prism-signing/ 이 있으면 새로 만들지 않고 그 인증서를 다시 넣기만 한다
# (같은 인증서를 계속 써야 맥이 권한을 기억한다).
#
# 비밀번호·인증서 내용은 화면에 찍지 않는다. 명령줄 인자로도 넘기지 않는다(ps에 보이지 않게).
#
# 옵션 (보통은 필요 없음)
#   --repo 주인/이름   비밀값을 넣을 저장소 (기본: 이 폴더의 GitHub 저장소)
#   --dir 경로         인증서를 둘 폴더 (기본: ~/Prism-signing)
#   --name 이름        인증서 이름 (기본: Prism Self Signed)
set -euo pipefail
umask 077

NAME="Prism Self Signed"
DIR="$HOME/Prism-signing"
REPO=""

while [ $# -gt 0 ]; do
  case "$1" in
    --repo) REPO="${2:?--repo 뒤에 주인/이름을 적어 주세요}"; shift 2 ;;
    --dir) DIR="${2:?--dir 뒤에 폴더 경로를 적어 주세요}"; shift 2 ;;
    --name) NAME="${2:?--name 뒤에 인증서 이름을 적어 주세요}"; shift 2 ;;
    -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
    *) echo "모르는 옵션이에요: $1 (도움말: --help)" >&2; exit 1 ;;
  esac
done

say() { printf '%s\n' "$*"; }
fail() { printf '✗ %s\n' "$*" >&2; exit 1; }

# ── 준비물 확인 ──────────────────────────────────────────────
[ "$(uname -s)" = "Darwin" ] || fail "맥에서 실행해 주세요."
command -v openssl >/dev/null 2>&1 || fail "openssl 이 없어요."
command -v gh >/dev/null 2>&1 || fail "GitHub CLI(gh)가 없어요. 설치: brew install gh  → 그다음: gh auth login"
gh auth status >/dev/null 2>&1 || fail "GitHub에 로그인이 안 되어 있어요. 먼저: gh auth login"

if [ -z "$REPO" ]; then
  # 스크립트가 있는 저장소 기준으로 찾는다 (어느 폴더에서 실행해도 되게)
  script_dir="$(cd "$(dirname "$0")" && pwd)"
  REPO="$(cd "$script_dir" && gh repo view --json nameWithOwner --jq .nameWithOwner 2>/dev/null)" \
    || fail "저장소를 알 수 없어요. --repo 주인/이름 으로 알려 주세요."
fi
say "저장소: $REPO"

P12="$DIR/cert.p12"
PASSFILE="$DIR/password.txt"

# 임시 파일은 끝나면(실패해도) 지운다
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# .p12 는 macOS의 security 도구가 읽을 수 있는 옛 형식이어야 한다: OpenSSL 3은 -legacy 가
# 필요하고, 맥 기본 LibreSSL은 원래 이 형식이다.
legacy=""
if openssl version | grep -q "^OpenSSL 3"; then legacy="-legacy"; fi

# ── 1. 인증서 만들기 (이미 있으면 그대로 쓴다) ──────────────────
if [ -f "$P12" ] && [ -f "$PASSFILE" ]; then
  say "이미 만든 인증서가 있어요: $DIR  → 새로 만들지 않고 그대로 씁니다."
  if [ -f "$DIR/name.txt" ]; then NAME="$(cat "$DIR/name.txt")"; fi
elif [ -e "$DIR" ] && [ -n "$(ls -A "$DIR" 2>/dev/null)" ]; then
  fail "$DIR 폴더가 있는데 cert.p12 / password.txt 가 없어요. 폴더를 확인하거나 --dir 로 다른 곳을 지정해 주세요."
else
  mkdir -p "$DIR"
  chmod 700 "$DIR"

  cat > "$WORK/cert.cnf" <<EOF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $NAME
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
EOF

  # 20년짜리: 만료되면 새 인증서가 되어 권한을 다시 묻게 된다
  openssl req -x509 -newkey rsa:2048 -nodes -days 7300 \
    -config "$WORK/cert.cnf" -keyout "$WORK/key.pem" -out "$WORK/cert.pem" >/dev/null 2>&1 \
    || fail "인증서를 만들지 못했어요 (openssl req)."

  # 무작위 비밀번호. 파일로만 두고 화면에는 찍지 않는다. openssl 에는 환경변수로 넘긴다.
  openssl rand -hex 24 | tr -d '\n' > "$PASSFILE"
  chmod 600 "$PASSFILE"

  # macOS의 security 도구가 읽을 수 있는 옛 형식으로 묶는다 (위의 legacy 참고)
  P12_PASS="$(cat "$PASSFILE")" \
    openssl pkcs12 -export $legacy -inkey "$WORK/key.pem" -in "$WORK/cert.pem" \
      -name "$NAME" -out "$P12" -passout env:P12_PASS >/dev/null 2>&1 \
    || { rm -f "$P12" "$PASSFILE"; fail "인증서를 .p12 로 묶지 못했어요 (openssl pkcs12)."; }
  chmod 600 "$P12"
  printf '%s' "$NAME" > "$DIR/name.txt"
  say "인증서를 만들었어요: $P12 (이름: $NAME)"
fi

# 만든 .p12 가 비밀번호로 열리는지 확인 (내용은 버린다)
P12_PASS="$(cat "$PASSFILE")" \
  openssl pkcs12 $legacy -in "$P12" -passin env:P12_PASS -noout >/dev/null 2>&1 \
  || fail "$P12 를 비밀번호로 열 수 없어요. 폴더 안 파일이 서로 맞지 않는 것 같아요."

# ── 2. GitHub 비밀값 넣기 (값은 표준입력으로만 넘긴다) ─────────────
say "GitHub 비밀값을 넣는 중…"
base64 < "$P12" | tr -d '\n' | gh secret set MACOS_CERTIFICATE --repo "$REPO" >/dev/null \
  || fail "MACOS_CERTIFICATE 를 넣지 못했어요. 이 저장소에 쓰기 권한이 있는지 확인해 주세요."
gh secret set MACOS_CERTIFICATE_PASSWORD --repo "$REPO" < "$PASSFILE" >/dev/null \
  || fail "MACOS_CERTIFICATE_PASSWORD 를 넣지 못했어요."
printf '%s' "$NAME" | gh secret set MACOS_SIGNING_IDENTITY --repo "$REPO" >/dev/null \
  || fail "MACOS_SIGNING_IDENTITY 를 넣지 못했어요."

say ""
say "✓ 끝났어요. $REPO 에 비밀값 3개를 넣었어요:"
say "    MACOS_CERTIFICATE, MACOS_CERTIFICATE_PASSWORD, MACOS_SIGNING_IDENTITY"
say "  다음 배포부터 Prism·Prism Slides 맥 앱이 같은 인증서로 서명돼요."
say "  (이 인증서로 처음 서명된 버전으로 업데이트할 때 한 번은 권한을 더 물을 수 있어요.)"
say ""
say "⚠ 꼭 백업하세요: $DIR 폴더 전체 (cert.p12 와 password.txt)"
say "  - 비밀번호 관리자(1Password 등)나 암호화된 USB처럼 안전한 곳에 보관하세요."
say "  - 이 폴더를 git 저장소·메신저·이메일에 올리지 마세요."
say "  - 잃어버리면 새로 만들 수는 있지만, 그 뒤 첫 업데이트 때 맥이 권한을 다시 물어요."
