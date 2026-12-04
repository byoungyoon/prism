#!/usr/bin/env bash
# Prism 배포용 '고정 서명 인증서'(자체 서명)를 한 번만 만든다.
# 같은 인증서로 매번 서명해야 macOS가 업데이트 뒤에도 준 권한(폴더·화면 기록·키체인)을 기억한다.
#
#   scripts/make-signing-cert.sh            → ./prism-signing/ 에 파일이 생긴다
#
# 끝나면 GitHub 저장소 Settings → Secrets and variables → Actions 에 세 개를 넣는다:
#   MACOS_CERTIFICATE          = prism-signing/cert.p12.b64 파일 내용
#   MACOS_CERTIFICATE_PASSWORD = 화면에 나온 비밀번호
#   MACOS_SIGNING_IDENTITY     = Prism Self Signed
# (gh CLI가 있으면 마지막에 나오는 명령 세 줄을 그대로 실행해도 된다)
# prism-signing/ 폴더는 안전한 곳에 보관하고 저장소에 올리지 않는다. 잃어버리면 새로 만들 수
# 있지만, 그 다음 업데이트 한 번은 macOS가 권한을 다시 묻는다.
set -euo pipefail

NAME="${1:-Prism Self Signed}"
OUT="prism-signing"
if [ -e "$OUT" ]; then
  echo "$OUT 폴더가 이미 있어요. 같은 인증서를 계속 써야 하니 지우지 말고 그대로 쓰세요." >&2
  exit 1
fi
mkdir -p "$OUT"
chmod 700 "$OUT"
PASSWORD=$(openssl rand -hex 16)

cat > "$OUT/cert.cnf" <<EOF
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
  -config "$OUT/cert.cnf" -keyout "$OUT/key.pem" -out "$OUT/cert.pem" 2>/dev/null

# macOS의 security 도구가 읽을 수 있는 옛 형식으로 묶는다 (OpenSSL 3은 -legacy가 필요)
legacy=""
if openssl version | grep -q "^OpenSSL 3"; then legacy="-legacy"; fi
openssl pkcs12 -export $legacy -inkey "$OUT/key.pem" -in "$OUT/cert.pem" \
  -name "$NAME" -out "$OUT/cert.p12" -passout "pass:$PASSWORD"
base64 < "$OUT/cert.p12" | tr -d '\n' > "$OUT/cert.p12.b64"
printf '%s' "$PASSWORD" > "$OUT/password.txt"
rm -f "$OUT/cert.cnf"

echo "만들었어요: $OUT/"
echo "  인증서 이름(MACOS_SIGNING_IDENTITY): $NAME"
echo "  비밀번호(MACOS_CERTIFICATE_PASSWORD): $PASSWORD"
echo
echo "gh CLI로 바로 넣으려면:"
echo "  gh secret set MACOS_CERTIFICATE < $OUT/cert.p12.b64"
echo "  gh secret set MACOS_CERTIFICATE_PASSWORD < $OUT/password.txt"
echo "  gh secret set MACOS_SIGNING_IDENTITY --body \"$NAME\""
