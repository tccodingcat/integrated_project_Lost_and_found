#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="${SCRIPT_DIR}"
COMPOSE_LOCAL_ENV_FILE="${COMPOSE_LOCAL_ENV_FILE:-${PROJECT_DIR}/.env.compose-local}"
COMPOSE_LOCAL_TLS_MODE="self-signed"
COMPOSE_LOCAL_SERVER_NAME="localhost"
COMPOSE_LOCAL_SSL_DIR="${COMPOSE_LOCAL_SSL_DIR:-./docker/nginx/ssl}"

# Reuse the setup helpers so shell-side weak-secret handling stays aligned.
# shellcheck source=./setup.sh
source "${PROJECT_DIR}/setup.sh"

ENV_FILE="${COMPOSE_LOCAL_ENV_FILE}"

log_local() {
  printf '[compose-local] %s\n' "$1" >&2
}

require_command() {
  if [[ "$#" -eq 0 ]]; then
    printf 'Usage: %s <docker compose command> [args...]\n' "${BASH_SOURCE[0]##*/}" >&2
    exit 1
  fi
}

ensure_local_compose_env_file() {
  if [[ -f "${ENV_FILE}" ]]; then
    chmod 600 "${ENV_FILE}"
    return
  fi

  install -m 0600 /dev/null "${ENV_FILE}"
}

resolve_local_session_secret() {
  local current_secret resolved_secret

  current_secret="$(read_env_value_from_file "SESSION_SECRET")"
  if ! is_weak_session_secret "${current_secret}"; then
    printf '%s' "${current_secret}"
    return
  fi

  if [[ -n "${COMPOSE_LOCAL_SESSION_SECRET:-}" ]]; then
    resolved_secret="${COMPOSE_LOCAL_SESSION_SECRET}"
  else
    resolved_secret="$(generate_strong_secret)"
  fi

  if is_weak_session_secret "${resolved_secret}"; then
    printf 'COMPOSE_LOCAL_SESSION_SECRET must be a strong secret when provided.\n' >&2
    exit 1
  fi

  printf '%s' "${resolved_secret}"
}

ensure_local_compose_env() {
  local session_secret

  ensure_local_compose_env_file
  session_secret="$(resolve_local_session_secret)"

  upsert_env_value "SESSION_SECRET" "${session_secret}"
  upsert_env_value "NGINX_TLS_MODE" "${COMPOSE_LOCAL_TLS_MODE}"
  upsert_env_value "NGINX_SERVER_NAME" "${COMPOSE_LOCAL_SERVER_NAME}"
  upsert_env_value "NGINX_SSL_DIR" "${COMPOSE_LOCAL_SSL_DIR}"
}

main() {
  require_command "$@"
  ensure_local_compose_env
  log_local "Using ${ENV_FILE} for localhost self-signed Docker Compose"
  docker compose --env-file "${ENV_FILE}" "$@"
}

main "$@"
