#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="${SCRIPT_DIR}"
ENV_EXAMPLE="${PROJECT_DIR}/.env.example"
ENV_FILE="${PROJECT_DIR}/.env"

log() {
  printf '[setup] %s\n' "$1"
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

ensure_ufw_forward_policy() {
  local ufw_defaults="/etc/default/ufw"

  if grep -q '^DEFAULT_FORWARD_POLICY=' "${ufw_defaults}"; then
    sed -i 's/^DEFAULT_FORWARD_POLICY=.*/DEFAULT_FORWARD_POLICY="ACCEPT"/' "${ufw_defaults}"
  else
    printf '\nDEFAULT_FORWARD_POLICY="ACCEPT"\n' >>"${ufw_defaults}"
  fi
}

ensure_docker_user_chain() {
  local after_rules="/etc/ufw/after.rules"
  local marker_begin="# BEGIN DOCKER UFW RULES"
  local marker_end="# END DOCKER UFW RULES"

  if grep -qF "${marker_begin}" "${after_rules}"; then
    return
  fi

  cat >>"${after_rules}" <<'EOF'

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

configure_ufw() {
  log "Configuring UFW for SSH, HTTP, and HTTPS"
  ensure_ufw_forward_policy
  ensure_docker_user_chain

  ufw --force reset
  ufw default deny incoming
  ufw default allow outgoing
  ufw allow OpenSSH
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw --force enable
}

prepare_project_env() {
  if [[ ! -f "${ENV_FILE}" && -f "${ENV_EXAMPLE}" ]]; then
    log "Creating .env from .env.example"
    cp "${ENV_EXAMPLE}" "${ENV_FILE}"
    chmod 600 "${ENV_FILE}"
  fi
}

show_next_steps() {
  cat <<EOF

Setup completed.

Next steps:
1. Review ${ENV_FILE} and replace placeholder secrets before deployment.
2. Re-login or run 'newgrp docker' if you want to use Docker without sudo.
3. Start the stack with: docker compose up --build -d
4. Check firewall status with: ufw status verbose
EOF
}

main() {
  require_root
  detect_os
  install_base_packages
  install_docker
  configure_ufw
  prepare_project_env
  show_next_steps
}

main "$@"
