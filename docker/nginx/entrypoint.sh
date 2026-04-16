#!/bin/sh
set -eu

SSL_DIR="/etc/nginx/ssl"
CRT_FILE="${SSL_DIR}/dev.crt"
KEY_FILE="${SSL_DIR}/dev.key"

mkdir -p "${SSL_DIR}"

if [ ! -f "${CRT_FILE}" ] || [ ! -f "${KEY_FILE}" ]; then
  openssl req \
    -x509 \
    -nodes \
    -newkey rsa:2048 \
    -keyout "${KEY_FILE}" \
    -out "${CRT_FILE}" \
    -days 365 \
    -subj "/C=HK/ST=Hong Kong/L=Hong Kong/O=Lost and Found/OU=Local Development/CN=localhost"
fi

exec nginx -g "daemon off;"
