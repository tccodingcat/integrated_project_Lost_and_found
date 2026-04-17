#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="${SCRIPT_DIR}"
ENV_EXAMPLE="${PROJECT_DIR}/.env.example"
ENV_FILE="${PROJECT_DIR}/.env"
SSHD_HARDENING_CONFIG="${SSHD_HARDENING_CONFIG:-/etc/ssh/sshd_config.d/10-integrated-project.conf}"
UFW_DEFAULTS_FILE="${UFW_DEFAULTS_FILE:-/etc/default/ufw}"
UFW_AFTER_RULES_FILE="${UFW_AFTER_RULES_FILE:-/etc/ufw/after.rules}"
SETUP_ENV_CREATED_FROM_TEMPLATE="false"
SESSION_SECRET_ROTATED="false"
CURRENT_SSH_PORT_BEFORE_CHANGES=""

log() {
  printf '[setup] %s\n' "$1" >&2
}

print_usage() {
  cat >&2 <<'EOF'
Usage:
  sudo bash setup.sh
  sudo bash setup.sh bootstrap
  bash setup.sh existing-vps

Modes:
  bootstrap    Full host bootstrap for a fresh VPS.
  existing-vps Generate or repair .env for an already-managed VPS without host changes.
EOF
}

require_root() {
  if [[ "${EUID}" -ne 0 ]]; then
    printf 'This script must run as root. Use: sudo bash setup.sh\n' >&2
    exit 1
  fi
}

detect_os() {
  if [[ ! -r /etc/os-release ]]; then
    printf 'Cannot detect operating system.\n' >&2
    exit 1
  fi

  # shellcheck disable=SC1091
  . /etc/os-release

  case "${ID:-}" in
    ubuntu|debian)
      OS_ID="${ID}"
      OS_VERSION_CODENAME="${VERSION_CODENAME:-}"
      ;;
    *)
      printf 'Unsupported operating system: %s. This script supports Ubuntu and Debian.\n' "${ID:-unknown}" >&2
      exit 1
      ;;
  esac

  if [[ -z "${OS_VERSION_CODENAME}" ]]; then
    printf 'Could not determine VERSION_CODENAME from /etc/os-release.\n' >&2
    exit 1
  fi
}

trim_whitespace() {
  local value="$1"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  printf '%s' "${value}"
}

strip_wrapping_quotes() {
  local value="$1"

  if [[ "${#value}" -ge 2 ]]; then
    local first_char="${value:0:1}"
    local last_char="${value: -1}"

    if [[ ("${first_char}" == '"' || "${first_char}" == "'") && "${first_char}" == "${last_char}" ]]; then
      value="${value:1:-1}"
    fi
  fi

  printf '%s' "${value}"
}

strip_inline_comment() {
  local value="$1"

  printf '%s' "${value}" | sed 's/[[:space:]]#.*$//'
}

normalize_env_value() {
  local value="$1"

  value="$(trim_whitespace "${value}")"
  value="$(strip_wrapping_quotes "${value}")"
  value="$(strip_inline_comment "${value}")"
  value="$(trim_whitespace "${value}")"
  printf '%s' "${value}"
}

load_setup_env_file() {
  local line env_key env_value

  if [[ ! -f "${ENV_FILE}" ]]; then
    return
  fi

  while IFS= read -r line || [[ -n "${line}" ]]; do
    line="$(trim_whitespace "${line}")"

    if [[ -z "${line}" || "${line:0:1}" == "#" || "${line}" != *=* ]]; then
      continue
    fi

    env_key="$(trim_whitespace "${line%%=*}")"

    case "${env_key}" in
      SETUP_ENABLE_SSH|SETUP_SSH_PORT|SETUP_SSH_TARGET_USER|SETUP_SSH_KEY_ONLY|SETUP_SSH_PERMIT_ROOT_LOGIN|SETUP_CONFIRM)
        if [[ -n "${!env_key+x}" ]]; then
          continue
        fi

        env_value="$(normalize_env_value "${line#*=}")"
        printf -v "${env_key}" '%s' "${env_value}"
        export "${env_key}"
        ;;
    esac
  done < "${ENV_FILE}"

  return 0
}

read_env_value_from_file() {
  local target_key="$1"
  local line env_key env_value found_value=""

  if [[ ! -f "${ENV_FILE}" ]]; then
    return
  fi

  while IFS= read -r line || [[ -n "${line}" ]]; do
    line="$(trim_whitespace "${line}")"

    if [[ -z "${line}" || "${line:0:1}" == "#" || "${line}" != *=* ]]; then
      continue
    fi

    env_key="$(trim_whitespace "${line%%=*}")"
    if [[ "${env_key}" != "${target_key}" ]]; then
      continue
    fi

    env_value="$(normalize_env_value "${line#*=}")"
    found_value="${env_value}"
  done < "${ENV_FILE}"

  printf '%s' "${found_value}"
}

upsert_env_value() {
  local target_key="$1"
  local target_value="$2"
  local temp_file

  temp_file="$(mktemp)"
  awk -v key="${target_key}" -v value="${target_value}" '
    BEGIN {
      updated = 0
    }
    {
      trimmed = $0
      sub(/^[[:space:]]+/, "", trimmed)
      if (trimmed ~ ("^" key "=")) {
        if (!updated) {
          print key "=" value
          updated = 1
        }
        next
      }

      print
    }
    END {
      if (!updated) {
        print key "=" value
      }
    }
  ' "${ENV_FILE}" >"${temp_file}"

  mv "${temp_file}" "${ENV_FILE}"
  chmod 600 "${ENV_FILE}"
}

apply_setup_defaults() {
  local detected_ssh_target_user=""

  if [[ -z "${SETUP_SSH_TARGET_USER:-}" ]]; then
    detected_ssh_target_user="$(detect_setup_ssh_target_user || true)"
  fi

  SETUP_ENABLE_SSH="${SETUP_ENABLE_SSH:-true}"
  SETUP_SSH_PORT="${SETUP_SSH_PORT:-10100}"
  SETUP_SSH_TARGET_USER="${SETUP_SSH_TARGET_USER:-${detected_ssh_target_user}}"
  SETUP_SSH_KEY_ONLY="${SETUP_SSH_KEY_ONLY:-true}"
  SETUP_SSH_PERMIT_ROOT_LOGIN="${SETUP_SSH_PERMIT_ROOT_LOGIN:-no}"
}

detect_setup_ssh_target_user() {
  local candidate=""

  candidate="$(trim_whitespace "${SUDO_USER:-}")"
  if [[ -n "${candidate}" && "${candidate}" != "root" ]]; then
    printf '%s' "${candidate}"
    return 0
  fi

  return 1
}

is_truthy() {
  case "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')" in
    1|true|yes|on)
      return 0
      ;;
    0|false|no|off)
      return 1
      ;;
    *)
      printf 'Invalid boolean value: %s\n' "$1" >&2
      return 1
      ;;
  esac
}

validate_boolean() {
  case "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')" in
    1|true|yes|on|0|false|no|off)
      return 0
      ;;
    *)
      printf 'Invalid boolean value: %s\n' "$1" >&2
      return 1
      ;;
  esac
}

validate_port() {
  local port="$1"

  if [[ ! "${port}" =~ ^[0-9]+$ ]] || (( port < 1 || port > 65535 )); then
    printf 'Invalid TCP port: %s\n' "${port}" >&2
    return 1
  fi
}

resolve_user_passwd_entry() {
  local username="$1"
  local passwd_entry

  passwd_entry="$(getent passwd "${username}" || true)"
  if [[ -z "${passwd_entry}" ]]; then
    printf 'User not found for SSH setup: %s\n' "${username}" >&2
    return 1
  fi

  printf '%s' "${passwd_entry}"
}

resolve_user_home() {
  local username="$1"
  local passwd_entry

  passwd_entry="$(resolve_user_passwd_entry "${username}")" || return 1
  printf '%s' "${passwd_entry}" | cut -d: -f6
}

resolve_user_uid() {
  local username="$1"
  local passwd_entry

  passwd_entry="$(resolve_user_passwd_entry "${username}")" || return 1
  printf '%s' "${passwd_entry}" | cut -d: -f3
}

read_path_owner_uid() {
  local path="$1"

  if stat -c '%u' "${path}" >/dev/null 2>&1; then
    stat -c '%u' "${path}"
    return
  fi

  stat -f '%u' "${path}"
}

read_path_mode() {
  local path="$1"

  if stat -c '%a' "${path}" >/dev/null 2>&1; then
    stat -c '%a' "${path}"
    return
  fi

  stat -f '%OLp' "${path}"
}

validate_secure_ssh_path() {
  local path="$1"
  local expected_uid="$2"
  local label="$3"
  local owner_uid mode

  if [[ ! -e "${path}" ]]; then
    printf 'Missing required SSH path for %s: %s\n' "${label}" "${path}" >&2
    return 1
  fi

  owner_uid="$(read_path_owner_uid "${path}")"
  mode="$(read_path_mode "${path}")"

  if [[ "${owner_uid}" != "${expected_uid}" && "${owner_uid}" != "0" ]]; then
    printf 'Invalid ownership for %s: %s must be owned by uid %s or root.\n' "${label}" "${path}" "${expected_uid}" >&2
    return 1
  fi

  if (( (8#${mode}) & 022 )); then
    printf 'Invalid permissions for %s: %s must not be group/world writable (found %s).\n' "${label}" "${path}" "${mode}" >&2
    return 1
  fi
}

require_ssh_authorized_keys() {
  local username="$1"
  local user_home ssh_dir authorized_keys_file expected_uid

  user_home="$(resolve_user_home "${username}")" || return 1
  expected_uid="$(resolve_user_uid "${username}")" || return 1
  ssh_dir="${user_home}/.ssh"
  authorized_keys_file="${user_home}/.ssh/authorized_keys"

  if [[ ! -s "${authorized_keys_file}" ]]; then
    printf 'SETUP_SSH_KEY_ONLY=true requires a non-empty %s for user %s before setup can continue.\n' \
      "${authorized_keys_file}" \
      "${username}" >&2
    return 1
  fi

  validate_secure_ssh_path "${ssh_dir}" "${expected_uid}" ".ssh directory" || return 1
  validate_secure_ssh_path "${authorized_keys_file}" "${expected_uid}" "authorized_keys" || return 1
}

validate_setup_env() {
  validate_boolean "${SETUP_ENABLE_SSH}" || return 1
  validate_boolean "${SETUP_SSH_KEY_ONLY}" || return 1
  validate_port "${SETUP_SSH_PORT}" || return 1

  case "${SETUP_SSH_PERMIT_ROOT_LOGIN}" in
    no|yes|prohibit-password|without-password|forced-commands-only)
      ;;
    *)
      printf 'Invalid SETUP_SSH_PERMIT_ROOT_LOGIN value: %s\n' "${SETUP_SSH_PERMIT_ROOT_LOGIN}" >&2
      return 1
      ;;
  esac

  if ! is_truthy "${SETUP_ENABLE_SSH}"; then
    return 0
  fi

  if [[ -z "$(trim_whitespace "${SETUP_SSH_TARGET_USER}")" ]]; then
    printf 'SETUP_SSH_TARGET_USER is required when SETUP_ENABLE_SSH=true. Set it to the existing admin account that already has your SSH key.\n' >&2
    return 1
  fi

  if [[ "${SETUP_SSH_PORT}" == "10100" ]]; then
    printf 'SETUP_SSH_PORT must be changed from the placeholder port 10100 before setup can continue. Use a real SSH port such as 2222.\n' >&2
    return 1
  fi

  case "${SETUP_SSH_PORT}" in
    80|443)
      printf 'SETUP_SSH_PORT must not use web ports 80 or 443: %s\n' "${SETUP_SSH_PORT}" >&2
      return 1
      ;;
  esac

  if [[ "${SETUP_SSH_TARGET_USER}" == "root" && "${SETUP_SSH_PERMIT_ROOT_LOGIN}" == "no" ]]; then
    printf 'SETUP_SSH_TARGET_USER=root requires SETUP_SSH_PERMIT_ROOT_LOGIN to explicitly allow root login.\n' >&2
    return 1
  fi

  if is_truthy "${SETUP_SSH_KEY_ONLY}"; then
    require_ssh_authorized_keys "${SETUP_SSH_TARGET_USER}" || return 1
  fi
}

is_weak_session_secret() {
  local secret="$1"
  local normalized_secret

  normalized_secret="$(printf '%s' "${secret}" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"

  if [[ -z "${normalized_secret}" || "${#secret}" -lt 32 ]]; then
    return 0
  fi

  case "${normalized_secret}" in
    change-me|changeme|secret|test-secret|default|password|replace-me|replaceme|your-secret-here|example|sample)
      return 0
      ;;
  esac

  if [[ "${secret}" =~ ^(.)\1+$ ]]; then
    return 0
  fi

  return 1
}

generate_strong_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
    return
  fi

  od -An -N32 -tx1 /dev/urandom | tr -d ' \n'
}

read_session_secret_from_env_file() {
  read_env_value_from_file "SESSION_SECRET"
}

ensure_default_node_env() {
  local current_node_env

  current_node_env="$(read_env_value_from_file "NODE_ENV")"
  if [[ -n "${current_node_env}" ]]; then
    export NODE_ENV="${current_node_env}"
    return
  fi

  upsert_env_value "NODE_ENV" "production"
  export NODE_ENV="production"
  log "Defaulted NODE_ENV to production in ${ENV_FILE}"
}

ensure_strong_session_secret() {
  local current_secret generated_secret

  current_secret="$(read_session_secret_from_env_file)"
  if ! is_weak_session_secret "${current_secret}"; then
    SESSION_SECRET_ROTATED="false"
    export SESSION_SECRET="${current_secret}"
    return
  fi

  generated_secret="$(generate_strong_secret)"
  upsert_env_value "SESSION_SECRET" "${generated_secret}"
  SESSION_SECRET_ROTATED="true"
  export SESSION_SECRET="${generated_secret}"
  log "Replaced weak SESSION_SECRET in ${ENV_FILE} with a generated strong secret"
}

ensure_setup_ssh_target_user() {
  local current_target_user env_file_target_user detected_target_user

  if ! is_truthy "${SETUP_ENABLE_SSH}"; then
    return 0
  fi

  current_target_user="$(trim_whitespace "${SETUP_SSH_TARGET_USER:-}")"
  env_file_target_user="$(trim_whitespace "$(read_env_value_from_file "SETUP_SSH_TARGET_USER")")"

  if [[ -z "${current_target_user}" ]]; then
    detected_target_user="$(detect_setup_ssh_target_user || true)"
    if [[ -z "${detected_target_user}" ]]; then
      return 0
    fi

    current_target_user="${detected_target_user}"
    export SETUP_SSH_TARGET_USER="${current_target_user}"
  fi

  if [[ -n "${env_file_target_user}" ]]; then
    return 0
  fi

  upsert_env_value "SETUP_SSH_TARGET_USER" "${current_target_user}"
  log "Auto-filled SETUP_SSH_TARGET_USER in ${ENV_FILE} with ${current_target_user}"
}

print_env_review_required() {
  local ssh_target_user_guidance

  if [[ -n "$(trim_whitespace "${SETUP_SSH_TARGET_USER:-}")" ]]; then
    ssh_target_user_guidance="- Confirm SETUP_SSH_TARGET_USER=${SETUP_SSH_TARGET_USER} matches the existing admin account that already has your SSH key."
  else
    ssh_target_user_guidance="- Set SETUP_SSH_TARGET_USER to the existing admin account that already has your SSH key."
  fi

  cat >&2 <<EOF
Review ${ENV_FILE} before re-running setup.
Required edits:
- Set SETUP_SSH_PORT to a real SSH port, for example 2222, and never leave it at 10100, 80, or 443.
${ssh_target_user_guidance}
- Re-run interactively and answer yes, or set SETUP_CONFIRM=yes for non-interactive execution.
EOF
}

require_setup_confirmation() {
  local confirmation_value=""

  confirmation_value="$(printf '%s' "${SETUP_CONFIRM:-}" | tr '[:upper:]' '[:lower:]')"
  if [[ "${confirmation_value}" == "yes" ]]; then
    return 0
  fi

  if [[ ! -t 0 ]]; then
    printf 'Non-interactive setup requires SETUP_CONFIRM=yes before host changes will be applied.\n' >&2
    return 1
  fi

  printf 'Type "yes" to continue applying host changes: ' >&2
  read -r confirmation_value
  if [[ "${confirmation_value}" != "yes" ]]; then
    printf 'Setup aborted without confirmation.\n' >&2
    return 1
  fi
}

capture_current_ssh_port_before_changes() {
  local current_ssh_port=""

  CURRENT_SSH_PORT_BEFORE_CHANGES=""
  if ! is_truthy "${SETUP_ENABLE_SSH}"; then
    return 0
  fi

  current_ssh_port="$(detect_current_ssh_port || true)"
  if [[ -n "${current_ssh_port}" ]]; then
    validate_port "${current_ssh_port}" || return 1
  fi

  CURRENT_SSH_PORT_BEFORE_CHANGES="${current_ssh_port}"
}

print_setup_summary() {
  local secret_status ssh_mode current_ssh_port firewall_summary

  if [[ "${SESSION_SECRET_ROTATED}" == "true" ]]; then
    secret_status="generated strong value during preflight"
  else
    secret_status="existing strong value"
  fi

  ssh_mode="disabled"
  firewall_summary="allow 80/tcp, 443/tcp, and routed Docker forwarding for nginx"

  if is_truthy "${SETUP_ENABLE_SSH}"; then
    ssh_mode="enabled"
    current_ssh_port="${CURRENT_SSH_PORT_BEFORE_CHANGES:-not detected}"

    if [[ -n "${CURRENT_SSH_PORT_BEFORE_CHANGES}" && "${CURRENT_SSH_PORT_BEFORE_CHANGES}" != "${SETUP_SSH_PORT}" ]]; then
      firewall_summary="${firewall_summary}; keep ${CURRENT_SSH_PORT_BEFORE_CHANGES}/tcp open during migration and add ${SETUP_SSH_PORT}/tcp"
    else
      firewall_summary="${firewall_summary}; allow ${SETUP_SSH_PORT}/tcp"
    fi
  fi

  cat >&2 <<EOF
Setup summary:
- NODE_ENV: ${NODE_ENV:-production}
- SESSION_SECRET: ${secret_status}
- SSH bootstrap: ${ssh_mode}
EOF

  if is_truthy "${SETUP_ENABLE_SSH}"; then
    cat >&2 <<EOF
- SSH target user: ${SETUP_SSH_TARGET_USER}
- Existing SSH port: ${CURRENT_SSH_PORT_BEFORE_CHANGES:-not detected}
- Target SSH port: ${SETUP_SSH_PORT}
- SSH key-only mode: ${SETUP_SSH_KEY_ONLY}
- PermitRootLogin: ${SETUP_SSH_PERMIT_ROOT_LOGIN}
EOF
  fi

  cat >&2 <<EOF
- Firewall plan: ${firewall_summary}
EOF
}

apt_install() {
  DEBIAN_FRONTEND=noninteractive apt-get install -y "$@"
}

install_base_packages() {
  log "Updating apt package index"
  apt-get update

  log "Installing base system packages"
  apt_install \
    ca-certificates \
    curl \
    git \
    gnupg \
    jq \
    lsb-release \
    openssl \
    software-properties-common \
    ufw
}

install_docker() {
  log "Installing Docker apt repository"
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/${OS_ID}/gpg" | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg

  cat >/etc/apt/sources.list.d/docker.list <<EOF
deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/${OS_ID} ${OS_VERSION_CODENAME} stable
EOF

  log "Installing Docker Engine and Compose plugin"
  apt-get update
  apt_install \
    containerd.io \
    docker-buildx-plugin \
    docker-ce \
    docker-ce-cli \
    docker-compose-plugin

  systemctl enable --now docker

  if [[ -n "${SUDO_USER:-}" && "${SUDO_USER}" != "root" ]]; then
    log "Adding ${SUDO_USER} to the docker group"
    usermod -aG docker "${SUDO_USER}"
  fi
}

ensure_ssh_server_installed() {
  if ! is_truthy "${SETUP_ENABLE_SSH}"; then
    return
  fi

  if dpkg -s openssh-server >/dev/null 2>&1; then
    log "openssh-server is already installed"
    return
  fi

  log "Installing openssh-server"
  apt_install openssh-server
}

write_sshd_hardening_config() {
  install -d -m 0755 "$(dirname "${SSHD_HARDENING_CONFIG}")"

  cat >"${SSHD_HARDENING_CONFIG}" <<EOF
Port ${SETUP_SSH_PORT}
PubkeyAuthentication yes
PermitRootLogin ${SETUP_SSH_PERMIT_ROOT_LOGIN}
PermitEmptyPasswords no
UsePAM yes
EOF

  if is_truthy "${SETUP_SSH_KEY_ONLY}"; then
    cat >>"${SSHD_HARDENING_CONFIG}" <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
ChallengeResponseAuthentication no
AuthenticationMethods publickey
EOF
  fi
}

validate_sshd_config() {
  local sshd_bin="/usr/sbin/sshd"

  if command -v sshd >/dev/null 2>&1; then
    sshd_bin="$(command -v sshd)"
  fi

  "${sshd_bin}" -t
}

configure_ssh() {
  if ! is_truthy "${SETUP_ENABLE_SSH}"; then
    log "Skipping SSH installation and hardening because SETUP_ENABLE_SSH=false"
    return
  fi

  log "Configuring sshd for port ${SETUP_SSH_PORT}"
  write_sshd_hardening_config
  validate_sshd_config
  systemctl enable --now ssh
  systemctl restart ssh
}

detect_current_ssh_port() {
  local sshd_bin="/usr/sbin/sshd"
  local current_port=""

  if command -v sshd >/dev/null 2>&1; then
    sshd_bin="$(command -v sshd)"
  elif [[ ! -x "${sshd_bin}" ]]; then
    return 0
  fi

  current_port="$("${sshd_bin}" -T 2>/dev/null | awk '$1 == "port" { print $2; exit }')"
  printf '%s' "${current_port}"
}

detect_primary_ipv4() {
  local address=""

  if command -v ip >/dev/null 2>&1; then
    address="$(ip route get 1.1.1.1 2>/dev/null | awk '
      {
        for (i = 1; i <= NF; i++) {
          if ($i == "src") {
            print $(i + 1)
            exit
          }
        }
      }
    ')"
    if [[ -n "${address}" ]]; then
      printf '%s' "${address}"
      return 0
    fi

    address="$(ip -4 addr show scope global 2>/dev/null | awk '
      $1 == "inet" {
        split($2, parts, "/")
        if (parts[1] != "" && parts[1] !~ /^127\./) {
          print parts[1]
          exit
        }
      }
    ')"
    if [[ -n "${address}" ]]; then
      printf '%s' "${address}"
      return 0
    fi
  fi

  if command -v hostname >/dev/null 2>&1; then
    address="$(hostname -I 2>/dev/null | awk '
      {
        for (i = 1; i <= NF; i++) {
          if ($i != "" && $i !~ /^127\./ && $i !~ /^172\.17\./) {
            print $i
            exit
          }
        }
      }
    ')"
    if [[ -n "${address}" ]]; then
      printf '%s' "${address}"
      return 0
    fi
  fi

  return 1
}

ensure_ufw_forward_policy() {
  local temp_file

  if [[ ! -f "${UFW_DEFAULTS_FILE}" ]]; then
    install -m 0644 /dev/null "${UFW_DEFAULTS_FILE}"
  fi

  if grep -q '^DEFAULT_FORWARD_POLICY=' "${UFW_DEFAULTS_FILE}"; then
    temp_file="$(mktemp)"
    awk '
      BEGIN {
        updated = 0
      }
      /^DEFAULT_FORWARD_POLICY=/ {
        if (!updated) {
          print "DEFAULT_FORWARD_POLICY=\"ACCEPT\""
          updated = 1
        }
        next
      }
      {
        print
      }
      END {
        if (!updated) {
          print "DEFAULT_FORWARD_POLICY=\"ACCEPT\""
        }
      }
    ' "${UFW_DEFAULTS_FILE}" >"${temp_file}"
    mv "${temp_file}" "${UFW_DEFAULTS_FILE}"
  else
    printf '\nDEFAULT_FORWARD_POLICY="ACCEPT"\n' >>"${UFW_DEFAULTS_FILE}"
  fi
}

render_docker_user_chain_block() {
  cat <<'EOF'
# BEGIN DOCKER UFW RULES
*filter
:DOCKER-USER - [0:0]
-A DOCKER-USER -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT
-A DOCKER-USER -i lo -j ACCEPT
-A DOCKER-USER -i docker0 -o docker0 -j ACCEPT
-A DOCKER-USER -j ufw-user-forward
-A DOCKER-USER -j DROP
COMMIT
# END DOCKER UFW RULES
EOF
}

ensure_docker_user_chain() {
  local marker_begin="# BEGIN DOCKER UFW RULES"
  local marker_end="# END DOCKER UFW RULES"
  local temp_file

  if [[ ! -f "${UFW_AFTER_RULES_FILE}" ]]; then
    install -m 0644 /dev/null "${UFW_AFTER_RULES_FILE}"
  fi

  temp_file="$(mktemp)"
  awk -v marker_begin="${marker_begin}" -v marker_end="${marker_end}" '
    index($0, marker_begin) {
      in_block = 1
      next
    }
    index($0, marker_end) {
      in_block = 0
      next
    }
    !in_block {
      print
    }
  ' "${UFW_AFTER_RULES_FILE}" >"${temp_file}"

  printf '\n' >>"${temp_file}"
  render_docker_user_chain_block >>"${temp_file}"
  mv "${temp_file}" "${UFW_AFTER_RULES_FILE}"
  chmod 0644 "${UFW_AFTER_RULES_FILE}"
}

build_ufw_backup_suffix() {
  if [[ -n "${UFW_BACKUP_SUFFIX:-}" ]]; then
    printf '%s' "${UFW_BACKUP_SUFFIX}"
    return
  fi

  date -u +%Y%m%d%H%M%S
}

backup_ufw_file() {
  local source_path="$1"
  local backup_suffix backup_path

  if [[ ! -f "${source_path}" ]]; then
    return 0
  fi

  backup_suffix="$(build_ufw_backup_suffix)"
  backup_path="${source_path}.integrated-project.bak.${backup_suffix}"
  cp -a "${source_path}" "${backup_path}"
  log "Backed up ${source_path} to ${backup_path}"
}

backup_ufw_config_files() {
  backup_ufw_file "${UFW_DEFAULTS_FILE}"
  backup_ufw_file "${UFW_AFTER_RULES_FILE}"
}

configure_ufw() {
  local current_ssh_port=""

  log "Configuring UFW for SSH, HTTP, and HTTPS"
  backup_ufw_config_files
  ensure_ufw_forward_policy
  ensure_docker_user_chain

  if is_truthy "${SETUP_ENABLE_SSH}"; then
    current_ssh_port="${CURRENT_SSH_PORT_BEFORE_CHANGES:-}"
    if [[ -z "${current_ssh_port}" ]]; then
      current_ssh_port="$(detect_current_ssh_port || true)"
    fi

    if [[ -n "${current_ssh_port}" && "${current_ssh_port}" != "${SETUP_SSH_PORT}" ]]; then
      validate_port "${current_ssh_port}" || return 1
      ufw allow "${current_ssh_port}/tcp"
    fi

    ufw allow "${SETUP_SSH_PORT}/tcp"
  fi

  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw route allow proto tcp from any to any port 80
  ufw route allow proto tcp from any to any port 443
  ufw --force enable
}

prepare_project_env() {
  if [[ -f "${ENV_FILE}" ]]; then
    return 0
  fi

  if [[ ! -f "${ENV_EXAMPLE}" ]]; then
    printf 'Missing %s and no %s template is available.\n' "${ENV_FILE}" "${ENV_EXAMPLE}" >&2
    return 1
  fi

  log "Creating .env from .env.example"
  cp "${ENV_EXAMPLE}" "${ENV_FILE}"
  chmod 600 "${ENV_FILE}"
  SETUP_ENV_CREATED_FROM_TEMPLATE="true"
}

disable_setup_ssh_bootstrap() {
  upsert_env_value "SETUP_ENABLE_SSH" "false"
  export SETUP_ENABLE_SSH="false"
}

ensure_existing_vps_nginx_ports() {
  local current_http_port current_https_port

  current_http_port="$(trim_whitespace "$(read_env_value_from_file "NGINX_HTTP_PORT")")"
  current_https_port="$(trim_whitespace "$(read_env_value_from_file "NGINX_HTTPS_PORT")")"

  if [[ -z "${current_http_port}" || "${current_http_port}" == "80" ]]; then
    upsert_env_value "NGINX_HTTP_PORT" "8080"
  fi

  if [[ -z "${current_https_port}" || "${current_https_port}" == "443" ]]; then
    upsert_env_value "NGINX_HTTPS_PORT" "8443"
  fi
}

preflight_setup() {
  prepare_project_env || return 1
  ensure_default_node_env || return 1
  load_setup_env_file || return 1
  apply_setup_defaults
  ensure_setup_ssh_target_user || return 1
  ensure_strong_session_secret || return 1

  if [[ "${SETUP_ENV_CREATED_FROM_TEMPLATE}" == "true" ]]; then
    print_env_review_required
    return 1
  fi

  validate_setup_env || return 1
  capture_current_ssh_port_before_changes || return 1
}

show_existing_vps_env_summary() {
  cat <<EOF

Existing VPS env ready.

Next steps:
1. Review ${ENV_FILE} and update runtime values such as MONGO_URI, REDIS_URL, and nginx settings.
2. Start or restart the stack with: docker compose up --build -d
EOF
}

run_existing_vps_mode() {
  prepare_project_env || return 1
  ensure_default_node_env || return 1
  disable_setup_ssh_bootstrap || return 1
  ensure_existing_vps_nginx_ports || return 1
  ensure_strong_session_secret || return 1
  show_existing_vps_env_summary
}

resolve_setup_mode() {
  local requested_mode="${1:-bootstrap}"

  case "${requested_mode}" in
    bootstrap|"")
      printf 'bootstrap'
      ;;
    existing-vps)
      printf 'existing-vps'
      ;;
    *)
      printf 'Unknown setup mode: %s\n' "${requested_mode}" >&2
      print_usage
      return 1
      ;;
  esac
}

show_next_steps() {
  local ssh_next_step local_ip local_ip_url connection_note

  if is_truthy "${SETUP_ENABLE_SSH}"; then
    ssh_next_step="2. Confirm SSH access for ${SETUP_SSH_TARGET_USER} on port ${SETUP_SSH_PORT} before ending your current root session."
  else
    ssh_next_step="2. SSH bootstrap is disabled because SETUP_ENABLE_SSH=false."
  fi

  local_ip="not detected"
  local_ip_url="not detected"
  if local_ip="$(detect_primary_ipv4 2>/dev/null || true)"; then
    if [[ -n "${local_ip}" ]]; then
      local_ip_url="https://${local_ip}/"
    fi
  fi

  connection_note="VMware NAT note: use the guest IP above or host port forwarding; bridged mode exposes the LAN IP directly."

  cat <<EOF

Setup completed.

Next steps:
1. Review ${ENV_FILE}, confirm NODE_ENV=production, and customize the bootstrap defaults you want to keep.
${ssh_next_step}
3. Re-login or run 'newgrp docker' if you want to use Docker without sudo.
4. Start the stack with: docker compose up --build -d
5. Check firewall status with: ufw status verbose

Connection info:
- Loopback URL: https://127.0.0.1/
- Local IP: ${local_ip}
- Local IP URL: ${local_ip_url}
- ${connection_note}
EOF
}

main() {
  local mode

  if (( $# > 1 )); then
    printf 'setup.sh accepts at most one optional mode argument.\n' >&2
    print_usage
    return 1
  fi

  mode="$(resolve_setup_mode "${1:-}")" || return 1
  if [[ "${mode}" == "existing-vps" ]]; then
    run_existing_vps_mode || return 1
    return 0
  fi

  require_root || return 1
  detect_os || return 1
  preflight_setup || return 1
  print_setup_summary
  require_setup_confirmation || return 1
  install_base_packages || return 1
  ensure_ssh_server_installed || return 1
  install_docker || return 1
  configure_ssh || return 1
  configure_ufw || return 1
  show_next_steps
}

if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
  main "$@"
fi
