#!/bin/sh
set -eu

if openssl x509 -checkend 2592000 -noout -in /certificates/server.crt 2>/dev/null; then
  echo "The certificate is still valid"
  exit 0
fi

work=$(mktemp -d)
cd "$work"

cat > authority <<'AUTHORITY'
[req]
prompt=no
distinguished_name=name
x509_extensions=rights
[name]
CN=Kino Service Desk local authority
[rights]
basicConstraints=critical,CA:TRUE,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
AUTHORITY

openssl req -x509 -newkey rsa:2048 -nodes -days 825 \
  -keyout ca.key -out ca.crt -config authority

openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=desk.localhost"

cat > names <<'NAMES'
subjectAltName=DNS:desk.localhost,DNS:api.desk.localhost,DNS:mailpit
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
NAMES

openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -days 825 -extfile names -out server.crt

rm ca.key
chmod 644 ca.crt server.crt server.key
cp ca.crt /trust/ca.crt
cp server.key server.crt /certificates/
echo "New certificate made"
