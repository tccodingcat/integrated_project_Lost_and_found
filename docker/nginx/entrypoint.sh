#!/bin/sh
set -eu

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

escape_sed_replacement() {
  printf '%s' "$1" | sed 's/[&|\\]/\\&/g'
}

require_non_empty_server_name() {
  if [ -z "$(printf '%s' "${NGINX_SERVER_NAME}" | tr -d '[:space:]')" ]; then
    fail "NGINX_SERVER_NAME must be set"
  fi
}

require_readable_file() {
  label="$1"
  file_path="$2"

  if [ ! -r "${file_path}" ] || [ ! -s "${file_path}" ]; then
    fail "${label} file must exist and be readable: ${file_path}"
  fi
}

generate_self_signed_certificate() {
  server_name="$1"
  subject="${SSL_SUBJECT:-/C=HK/ST=Hong Kong/L=Hong Kong/O=Lost and Found/OU=Local Development/CN=${server_name}}"

  if [ -n "${SSL_SUBJECT_ALT_NAMES:-}" ]; then
    subject_alt_names="${SSL_SUBJECT_ALT_NAMES}"
  elif [ "${server_name}" = "localhost" ]; then
    subject_alt_names="DNS:localhost,IP:127.0.0.1"
  else
    subject_alt_names="DNS:${server_name}"
  fi

  openssl req \
    -x509 \
    -nodes \
    -newkey rsa:2048 \
    -keyout "${CRT_KEY_FILE}" \
    -out "${CRT_FILE}" \
    -days "${SSL_DAYS}" \
    -subj "${subject}" \
    -addext "subjectAltName=${subject_alt_names}" \
    -addext "keyUsage=digitalSignature,keyEncipherment" \
    -addext "extendedKeyUsage=serverAuth"

  chmod 600 "${CRT_KEY_FILE}"
  chmod 644 "${CRT_FILE}"
}

render_config() {
  output_dir="$(dirname "${NGINX_CONFIG_FILE}")"
  snippet_tmp="$(mktemp "${output_dir}/default.conf.XXXXXX")"
  rendered_tmp="$(mktemp "${output_dir}/nginx.conf.XXXXXX")"

  sed \
    -e "s|__NGINX_SERVER_NAME__|$(escape_sed_replacement "${NGINX_SERVER_NAME}")|g" \
    -e "s|__NGINX_SSL_CERT_FILE__|$(escape_sed_replacement "${CRT_FILE}")|g" \
    -e "s|__NGINX_SSL_KEY_FILE__|$(escape_sed_replacement "${CRT_KEY_FILE}")|g" \
    -e "s|__NGINX_EDGE_RATE__|$(escape_sed_replacement "${NGINX_EDGE_RATE}")|g" \
    -e "s|__NGINX_EDGE_BURST__|$(escape_sed_replacement "${NGINX_EDGE_BURST}")|g" \
    -e "s|__NGINX_EDGE_CONN_LIMIT__|$(escape_sed_replacement "${NGINX_EDGE_CONN_LIMIT}")|g" \
    -e "s|__NGINX_AUTH_RATE__|$(escape_sed_replacement "${NGINX_AUTH_RATE}")|g" \
    -e "s|__NGINX_AUTH_BURST__|$(escape_sed_replacement "${NGINX_AUTH_BURST}")|g" \
    "${NGINX_TEMPLATE_FILE}" > "${snippet_tmp}"

  {
    cat <<'EOF'
worker_processes auto;
pid /var/run/nginx.pid;

events {
    worker_connections 1024;
}

http {
    include /etc/nginx/mime.types;
    default_type application/octet-stream;
    sendfile on;
    keepalive_timeout 65;

EOF
    sed 's/^/    /' "${snippet_tmp}"
    cat <<'EOF'
}
EOF
  } > "${rendered_tmp}"

  rm -f "${snippet_tmp}"
  mv "${rendered_tmp}" "${NGINX_CONFIG_FILE}"
}

NGINX_TLS_MODE="${NGINX_TLS_MODE:-auto}"
NGINX_SERVER_NAME="${NGINX_SERVER_NAME:-}"
NGINX_TEMPLATE_FILE="${NGINX_TEMPLATE_FILE:-/etc/nginx/conf.d/default.conf}"
# The container filesystem is read-only at runtime, so the rendered config must live on tmpfs.
NGINX_CONFIG_FILE="${NGINX_CONFIG_FILE:-/var/run/nginx/default.conf}"
NGINX_SSL_DIR="${NGINX_SSL_DIR:-${SSL_DIR:-/etc/nginx/ssl}}"
CRT_FILE="${NGINX_SSL_CERT_FILE:-${SSL_CERT_FILE:-${NGINX_SSL_DIR}/dev.crt}}"
CRT_KEY_FILE="${NGINX_SSL_KEY_FILE:-${SSL_KEY_FILE:-${NGINX_SSL_DIR}/dev.key}}"
NGINX_EDGE_RATE="${NGINX_EDGE_RATE:-20r/s}"
NGINX_EDGE_BURST="${NGINX_EDGE_BURST:-40}"
NGINX_EDGE_CONN_LIMIT="${NGINX_EDGE_CONN_LIMIT:-30}"
NGINX_AUTH_RATE="${NGINX_AUTH_RATE:-10r/m}"
NGINX_AUTH_BURST="${NGINX_AUTH_BURST:-10}"
SSL_DAYS="${SSL_DAYS:-365}"

case "${NGINX_TLS_MODE}" in
  auto|provided|self-signed)
    ;;
  *)
    fail "NGINX_TLS_MODE must be one of: auto, provided, self-signed"
    ;;
esac

require_non_empty_server_name

if [ ! -r "${NGINX_TEMPLATE_FILE}" ]; then
  fail "nginx template file must be readable: ${NGINX_TEMPLATE_FILE}"
fi

mkdir -p "${NGINX_SSL_DIR}"
mkdir -p "$(dirname "${CRT_FILE}")" "$(dirname "${CRT_KEY_FILE}")" "$(dirname "${NGINX_CONFIG_FILE}")"

if [ "${NGINX_TLS_MODE}" = "provided" ]; then
  require_readable_file "TLS certificate" "${CRT_FILE}"
  require_readable_file "TLS key" "${CRT_KEY_FILE}"
else
  cert_exists=0
  key_exists=0

  if [ -e "${CRT_FILE}" ]; then
    cert_exists=1
  fi

  if [ -e "${CRT_KEY_FILE}" ]; then
    key_exists=1
  fi

  if [ "${cert_exists}" -eq 1 ] && [ "${key_exists}" -eq 1 ]; then
    :
  elif [ "${cert_exists}" -eq 0 ] && [ "${key_exists}" -eq 0 ]; then
    generate_self_signed_certificate "${NGINX_SERVER_NAME}"
  else
    fail "Both TLS files must be absent or both must already exist in ${NGINX_TLS_MODE} mode"
  fi

  require_readable_file "TLS certificate" "${CRT_FILE}"
  require_readable_file "TLS key" "${CRT_KEY_FILE}"
fi

render_config
nginx -t -c "${NGINX_CONFIG_FILE}"
exec nginx -c "${NGINX_CONFIG_FILE}" -g "daemon off;"
