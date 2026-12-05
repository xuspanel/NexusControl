#!/usr/bin/env bash
# ==============================================================================
# NexusControl Enterprise Automated Deployment & Installation Engine
# Supported: Ubuntu 22.04/24.04/26.04+, Debian 11/12+, AlmaLinux/RHEL/Rocky 9/10+
# ==============================================================================

set -euo pipefail

# ------------------------------------------------------------------------------
# CLI Flags & Defaults (supports: curl -fsSL ... | sudo bash -s -- [flags])
# ------------------------------------------------------------------------------
PANEL_DOMAIN=""
ADMIN_EMAIL=""
INPUT_ADMIN_PASSWORD=""
PANEL_PORT="8787"
ALLOW_ALL=0
NO_SSL=0
NO_DOCKER=0
LICENSE_KEY=""
LICENSE_SERVER="${NEXUS_LICENSE_SERVER:-https://license.xus.me}"
NON_INTERACTIVE=0
REPO_URL="${NEXUS_REPO_URL:-https://github.com/xuspanel/NexusControl.git}"
USED_RELEASE_TARBALL=0

usage() {
  cat <<'EOF'
Usage: install.sh [OPTIONS]

Options:
  --domain <fqdn>        Domain or subdomain for the panel (leave omitted for IP-only)
  --email <email>        Admin email for SSL certificates and alerts
  --password <pass>      Initial admin password (auto-generated if omitted)
  --port <port>          Backend listen port (default: 8787)
  --allow-all            Set ALLOWED_IPS=0.0.0.0/0 without IP restriction prompt
  --no-ssl               Skip Let's Encrypt SSL provisioning (HTTP or IP-only)
  --no-docker            Skip Docker Engine installation
  --license-key <key>    Commercial license key for private release tarball & auto-activation
  --license-server <url> Commercial license & release server URL (default: https://license.xus.me)
  --non-interactive      Run unattended with zero interactive prompts
  -h, --help             Show this help message and exit
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --domain)
      PANEL_DOMAIN="${2:-}"
      shift 2
      ;;
    --email)
      ADMIN_EMAIL="${2:-}"
      shift 2
      ;;
    --password)
      INPUT_ADMIN_PASSWORD="${2:-}"
      shift 2
      ;;
    --port)
      PANEL_PORT="${2:-8787}"
      shift 2
      ;;
    --allow-all)
      ALLOW_ALL=1
      shift
      ;;
    --no-ssl)
      NO_SSL=1
      shift
      ;;
    --no-docker)
      NO_DOCKER=1
      shift
      ;;
    --license-key)
      LICENSE_KEY="${2:-}"
      shift 2
      ;;
    --license-server)
      LICENSE_SERVER="${2:-https://license.xus.me}"
      shift 2
      ;;
    --non-interactive)
      NON_INTERACTIVE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "❌ Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

# Normalize license server URL (strip trailing slashes)
LICENSE_SERVER="${LICENSE_SERVER%/}"

# Validate port number
if ! [[ "${PANEL_PORT}" =~ ^[0-9]+$ ]] || [ "${PANEL_PORT}" -lt 1 ] || [ "${PANEL_PORT}" -gt 65535 ]; then
  echo "❌ Invalid --port value '${PANEL_PORT}'. Must be an integer between 1 and 65535." >&2
  exit 1
fi

# ------------------------------------------------------------------------------
# 0. Root Privilege Check, Logging & ERR Trap (Must run BEFORE any redirect)
# ------------------------------------------------------------------------------
if [ "${EUID:-$(id -u)}" -ne 0 ]; then
  echo -e "\033[0;31m[ERROR]\033[0m This installer must be run as root (or with sudo)." >&2
  exit 1
fi

INSTALL_LOG="/var/log/nexuscontrol-install.log"
touch "${INSTALL_LOG}" 2>/dev/null && chmod 0600 "${INSTALL_LOG}" 2>/dev/null || true
exec > >(tee -a "${INSTALL_LOG}") 2>&1

trap 'echo "❌ Installation failed at line ${LINENO}: ${BASH_COMMAND} (see ${INSTALL_LOG})" >&2' ERR

# ANSI Color Palette
RED='\033[0;31m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
YELLOW='\033[1;33m'
PURPLE='\033[0;35m'
BOLD='\033[1m'
NC='\033[0m'

log_info() { echo -e "${BLUE}[INFO]${NC} $1"; }
log_success() { echo -e "${GREEN}[SUCCESS]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1" >&2; }

# Safe double-quoted .env serializer (escapes \, ", $, `)
env_quote() {
  local val="${1:-}"
  val="${val//\\/\\\\}"
  val="${val//\"/\\\"}"
  val="${val//\$/\\\$}"
  val="${val//\`/\\\`}"
  printf '"%s"' "${val}"
}

can_prompt_tty() {
  [ "${NON_INTERACTIVE}" -eq 0 ] && [ -r /dev/tty ] && [ -w /dev/tty ]
}

banner() {
  echo -e "${CYAN}${BOLD}"
  echo "╔═════════════════════════════════════════════════════════════════════════════╗"
  echo "║                     NexusControl Enterprise Installer                       ║"
  echo "║             Automated Universal Host & Dashboard Deployment                 ║"
  echo "╚═════════════════════════════════════════════════════════════════════════════╝"
  echo -e "${NC}"
}

banner
echo "=== NexusControl installation started at $(date) ==="
log_info "Install log: ${INSTALL_LOG}"

INSTALL_DIR="/opt/NexusControl"
BACKUP_DIR="/opt/nexus_backups"

# [SAFETY GUARD] Detect complete existing installation and redirect to update.sh
if [ -d "${INSTALL_DIR}" ] && [ -f "${INSTALL_DIR}/backend/server.js" ] && [ -f "${INSTALL_DIR}/update.sh" ]; then
  echo "=================================================================="
  echo "⚠️  NexusControl is already installed on this server!"
  echo "👉 Redirecting you to the safe Update & Migration Script..."
  echo "=================================================================="
  sleep 2
  exec bash "${INSTALL_DIR}/update.sh"
fi

# ------------------------------------------------------------------------------
# Pre-Flight Checks (Systemd, Disk Space, RAM/Swap)
# ------------------------------------------------------------------------------
log_info "Running pre-flight system checks..."

if [ ! -d /run/systemd/system ]; then
  log_error "systemd does not appear to be PID 1 on this host. NexusControl requires systemd."
  exit 1
fi

# Free disk check (warn if < 2 GB available on /opt or /)
DISK_TARGET="/opt"
[ -d "${DISK_TARGET}" ] || DISK_TARGET="/"
AVAIL_KB="$(df -Pk "${DISK_TARGET}" | awk 'NR==2 {print $4}')"
AVAIL_MB="$(( ${AVAIL_KB:-0} / 1024 ))"
if [ "${AVAIL_MB}" -lt 2048 ]; then
  log_warn "Low free disk space on ${DISK_TARGET}: ${AVAIL_MB} MB available (< 2048 MB recommended)."
else
  log_success "Disk check passed: ${AVAIL_MB} MB available on ${DISK_TARGET}."
fi

# RAM & Swap check (Vite build needs ~1.5 GB RAM + swap headroom)
MEM_TOTAL_KB="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)"
SWAP_TOTAL_KB="$(awk '/^SwapTotal:/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)"
MEM_TOTAL_MB="$(( MEM_TOTAL_KB / 1024 ))"
SWAP_TOTAL_MB="$(( SWAP_TOTAL_KB / 1024 ))"

if [ "${MEM_TOTAL_MB}" -lt 1536 ] && [ "${SWAP_TOTAL_MB}" -lt 512 ]; then
  log_warn "Low memory detected (${MEM_TOTAL_MB} MB RAM, ${SWAP_TOTAL_MB} MB swap). Frontend Vite builds may OOM without swap."
  if can_prompt_tty; then
    CREATE_SWAP="y"
    read -r -p "Create a 2 GB swapfile at /swapfile.nexus to prevent OOM during build? [Y/n]: " CREATE_SWAP < /dev/tty || CREATE_SWAP="y"
    if [[ ! "${CREATE_SWAP}" =~ ^[Nn]$ ]]; then
      if [ ! -f /swapfile.nexus ]; then
        log_info "Creating 2 GB swapfile at /swapfile.nexus..."
        (fallocate -l 2G /swapfile.nexus 2>/dev/null || dd if=/dev/zero of=/swapfile.nexus bs=1M count=2048 status=none)
        chmod 600 /swapfile.nexus
        mkswap /swapfile.nexus >/dev/null
        swapon /swapfile.nexus
        if ! grep -q "/swapfile.nexus" /etc/fstab 2>/dev/null; then
          echo "/swapfile.nexus none swap sw 0 0" >> /etc/fstab
        fi
        log_success "2 GB swapfile activated at /swapfile.nexus."
      fi
    fi
  else
    log_warn "Non-interactive mode: skipping automatic swap creation. Ensure at least 2 GB RAM+swap is available."
  fi
else
  log_success "Memory check passed: ${MEM_TOTAL_MB} MB RAM, ${SWAP_TOTAL_MB} MB swap."
fi

# ------------------------------------------------------------------------------
# Phase 1: OS Detection & Package Management
# ------------------------------------------------------------------------------
log_info "Phase 1: Detecting Operating System and Architecture..."

if [ ! -f /etc/os-release ]; then
  log_error "Cannot find /etc/os-release. Unsupported Linux environment."
  exit 1
fi

# shellcheck disable=SC1091
. /etc/os-release

OS_ID="${ID:-unknown}"
OS_ID_LIKE="${ID_LIKE:-}"
OS_NAME="${NAME:-Linux}"
OS_VERSION="${VERSION_ID:-}"
OS_CODENAME="${VERSION_CODENAME:-}"
ARCH="$(uname -m)"

log_info "Detected OS: ${BOLD}${OS_NAME} ${OS_VERSION}${NC} (${ARCH})"

OS_FAMILY="unknown"
COMBINED_ID="${OS_ID} ${OS_ID_LIKE}"

case "${COMBINED_ID}" in
  *ubuntu*|*debian*|*pop*|*mint*|*kali*)
    OS_FAMILY="debian"
    ;;
  *rhel*|*almalinux*|*centos*|*rocky*|*fedora*|*amzn*|*ol*)
    OS_FAMILY="rhel"
    ;;
  *)
    if command -v apt-get >/dev/null 2>&1; then
      OS_FAMILY="debian"
    elif command -v dnf >/dev/null 2>&1 || command -v yum >/dev/null 2>&1; then
      OS_FAMILY="rhel"
    else
      log_warn "Unknown OS family '${COMBINED_ID}'. Defaulting to Debian toolchain."
      OS_FAMILY="debian"
    fi
    ;;
esac

log_success "Normalized OS Family: ${BOLD}${OS_FAMILY^^}${NC}"

# Core Dependencies Installation
log_info "Installing core runtime packages (git, curl, nginx, certbot, zstd, wireguard, iptables, build tools)..."

if [ "${OS_FAMILY}" = "debian" ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y --no-install-recommends \
    curl \
    ca-certificates \
    gnupg \
    git \
    nginx \
    certbot \
    python3-certbot-nginx \
    zstd \
    wireguard \
    wireguard-tools \
    iptables \
    build-essential \
    python3 \
    tar \
    gzip \
    procps \
    openssl
elif [ "${OS_FAMILY}" = "rhel" ]; then
  PKG_MGR="dnf"
  if ! command -v dnf >/dev/null 2>&1; then
    PKG_MGR="yum"
  fi
  ${PKG_MGR} install -y epel-release || true
  ${PKG_MGR} install -y \
    curl \
    ca-certificates \
    git \
    nginx \
    certbot \
    python3-certbot-nginx \
    zstd \
    wireguard-tools \
    iptables \
    gcc \
    gcc-c++ \
    make \
    python3 \
    tar \
    gzip \
    procps-ng \
    openssl
fi

log_success "Core dependencies installed successfully."

# Node.js Smart Version Check & NodeSource Setup
log_info "Configuring Node.js runtime environment..."

install_node_22() {
  if [ "${OS_FAMILY}" = "debian" ]; then
    export DEBIAN_FRONTEND=noninteractive
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y nodejs
  elif [ "${OS_FAMILY}" = "rhel" ]; then
    curl -fsSL https://rpm.nodesource.com/setup_22.x | bash -
    ${PKG_MGR} install -y nodejs
  fi
}

if command -v node >/dev/null 2>&1; then
  NODE_VERSION="$(node -v | cut -d 'v' -f 2 | cut -d '.' -f 1)"
  log_info "Detected existing Node.js version: v${NODE_VERSION}"

  if [ "${NODE_VERSION}" -ge 22 ]; then
    log_success "Compatible Node.js environment found ($(node -v)). Skipping NodeSource installation."
  else
    log_warn "Node.js v${NODE_VERSION} is too old. NexusControl requires Node.js v22 or higher for native SQLite."
    if can_prompt_tty; then
      read -r -p "Upgrade server to Node.js 22 LTS now? (May affect other apps on this host) [y/N]: " UPGRADE_CONFIRM < /dev/tty || UPGRADE_CONFIRM="n"
      case "${UPGRADE_CONFIRM}" in
        [yY][eE][sS]|[yY])
          install_node_22
          log_success "Upgraded to Node.js $(node -v) and npm v$(npm -v)."
          ;;
        *)
          log_error "Installation halted by user. NexusControl requires Node.js v22+."
          exit 1
          ;;
      esac
    else
      log_info "Non-interactive mode: upgrading to Node.js 22 LTS..."
      install_node_22
      log_success "Upgraded to Node.js $(node -v) and npm v$(npm -v)."
    fi
  fi
else
  log_info "Node.js not found. Installing Node.js 22 LTS..."
  install_node_22
  log_success "Installed Node.js $(node -v) and npm v$(npm -v)."
fi

# Docker Engine Installation & Activation (optional via --no-docker)
if [ "${NO_DOCKER}" -eq 1 ]; then
  log_info "Skipping Docker Engine installation (--no-docker)."
else
  log_info "Configuring Docker Engine..."
  if command -v docker >/dev/null 2>&1; then
    log_success "Docker Engine is already installed ($(docker --version))."
  else
    log_info "Adding official Docker repository and installing docker-ce..."
    if [ "${OS_FAMILY}" = "debian" ]; then
      export DEBIAN_FRONTEND=noninteractive
      install -m 0755 -d /etc/apt/keyrings
      DOCKER_OS="${OS_ID}"
      if [ "${DOCKER_OS}" != "ubuntu" ] && [ "${DOCKER_OS}" != "debian" ]; then
        DOCKER_OS="ubuntu"
      fi
      curl -fsSL "https://download.docker.com/linux/${DOCKER_OS}/gpg" -o /etc/apt/keyrings/docker.asc 2>/dev/null || \
        curl -fsSL "https://download.docker.com/linux/ubuntu/gpg" -o /etc/apt/keyrings/docker.asc
      chmod a+r /etc/apt/keyrings/docker.asc

      DOCKER_CODENAME="${OS_CODENAME}"
      if [ -z "${DOCKER_CODENAME}" ]; then
        DOCKER_CODENAME="jammy"
      fi

      echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${DOCKER_OS} ${DOCKER_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
      apt-get update -y
      apt-get install -y docker-ce docker-ce-cli containerd.io
    elif [ "${OS_FAMILY}" = "rhel" ]; then
      ${PKG_MGR} install -y dnf-plugins-core 2>/dev/null || ${PKG_MGR} install -y yum-utils 2>/dev/null || true
      DOCKER_REPO_URL="https://download.docker.com/linux/centos/docker-ce.repo"
      if command -v dnf >/dev/null 2>&1 && dnf --version 2>/dev/null | head -n 1 | grep -qi "dnf5"; then
        log_info "Detected DNF5 — configuring Docker repo with 'dnf config-manager addrepo'..."
        dnf config-manager addrepo --from-repofile="${DOCKER_REPO_URL}" --overwrite || \
          curl -fsSL "${DOCKER_REPO_URL}" -o /etc/yum.repos.d/docker-ce.repo
      elif command -v dnf >/dev/null 2>&1; then
        dnf config-manager --add-repo "${DOCKER_REPO_URL}" || \
          curl -fsSL "${DOCKER_REPO_URL}" -o /etc/yum.repos.d/docker-ce.repo
      else
        yum-config-manager --add-repo "${DOCKER_REPO_URL}" || \
          curl -fsSL "${DOCKER_REPO_URL}" -o /etc/yum.repos.d/docker-ce.repo
      fi
      ${PKG_MGR} install -y docker-ce docker-ce-cli containerd.io
    fi
  fi

  systemctl daemon-reload
  systemctl enable docker 2>/dev/null || true
  systemctl start docker 2>/dev/null || true
  log_success "Docker Engine active and enabled."
fi

# ------------------------------------------------------------------------------
# Phase 2: Directory Scaffolding, Commercial Tarball Fetch & Preserve-Data Safety
# ------------------------------------------------------------------------------
log_info "Phase 2: Directory Scaffolding & Application Acquisition..."

# Extract license_id from an NX1.* token if needed so X-License-Key works with both short keys and signed tokens
resolve_license_header_key() {
  local raw="$1"
  if [[ "${raw}" == NX1.* ]]; then
    node -e '
      try {
        const parts = process.argv[1].trim().split(".");
        const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
        process.stdout.write(String(payload.license_id || process.argv[1]).trim());
      } catch {
        process.stdout.write(process.argv[1].trim());
      }
    ' "${raw}"
  else
    printf '%s' "${raw}"
  fi
}

# Download, SHA-256 verify, and extract a pre-built commercial release tarball
fetch_and_extract_release_tarball() {
  local target_dir="$1"
  local header_key
  header_key="$(resolve_license_header_key "${LICENSE_KEY}")"

  log_info "Querying latest commercial release from ${LICENSE_SERVER}/v1/releases/latest..."
  local meta_json
  meta_json="$(curl -fsSL \
    -H "X-License-Key: ${header_key}" \
    -H "Accept: application/json" \
    "${LICENSE_SERVER}/v1/releases/latest")"

  local parsed_meta
  parsed_meta="$(node -e '
    const data = JSON.parse(process.argv[1]);
    if (!data.version || !data.sha256) {
      console.error("Release metadata missing version or sha256.");
      process.exit(1);
    }
    const dl = data.downloadUrl || "";
    process.stdout.write([data.version, String(data.sha256).toLowerCase(), dl].join("\t"));
  ' "${meta_json}")"

  local release_version expected_sha256 download_url_raw
  IFS=$'\t' read -r release_version expected_sha256 download_url_raw <<< "${parsed_meta}"

  local download_url
  if [[ "${download_url_raw}" =~ ^https?:// ]]; then
    download_url="${download_url_raw}"
  else
    download_url="${LICENSE_SERVER}/v1/releases/download/${release_version}"
  fi

  local tmp_work
  tmp_work="$(mktemp -d)"
  local tmp_tar="${tmp_work}/nexuscontrol-v${release_version}.tar.gz"
  local tmp_headers="${tmp_work}/response.headers"

  log_info "Downloading NexusControl v${release_version} release tarball..."
  if ! curl -fsSL \
    -H "X-License-Key: ${header_key}" \
    -D "${tmp_headers}" \
    -o "${tmp_tar}" \
    "${download_url}"; then
    rm -rf "${tmp_work}"
    log_error "Failed to download release tarball from ${download_url}."
    exit 1
  fi

  # Verify SHA-256 checksum against metadata AND X-Checksum-SHA256 response header
  local actual_sha256 header_sha256
  actual_sha256="$(sha256sum "${tmp_tar}" | awk '{print tolower($1)}')"
  header_sha256="$(grep -i '^X-Checksum-SHA256:' "${tmp_headers}" 2>/dev/null | tail -n 1 | cut -d ':' -f2- | tr -d '[:space:]\r' | tr '[:upper:]' '[:lower:]' || true)"

  if [ "${actual_sha256}" != "${expected_sha256}" ]; then
    rm -rf "${tmp_work}"
    log_error "SHA-256 checksum mismatch! Expected ${expected_sha256}, got ${actual_sha256}. Aborting installation."
    exit 1
  fi

  if [ -n "${header_sha256}" ] && [ "${actual_sha256}" != "${header_sha256}" ]; then
    rm -rf "${tmp_work}"
    log_error "X-Checksum-SHA256 header mismatch! Header ${header_sha256}, actual ${actual_sha256}. Aborting installation."
    exit 1
  fi

  log_success "SHA-256 checksum verified (${actual_sha256})."

  mkdir -p "${target_dir}"
  tar -xzf "${tmp_tar}" -C "${target_dir}"
  rm -rf "${tmp_work}"

  USED_RELEASE_TARBALL=1
  log_success "Extracted NexusControl v${release_version} into ${target_dir}."
}

# Prompt for license key interactively if omitted and not inside an existing git checkout
if [ -z "${LICENSE_KEY}" ] && [ ! -d "${INSTALL_DIR}/.git" ] && can_prompt_tty; then
  read -r -p "Enter your NexusControl License Key (or leave blank for dev git checkout): " LICENSE_KEY < /dev/tty || true
fi

acquire_application_source() {
  local target_dir="$1"
  if [ -n "${LICENSE_KEY}" ]; then
    fetch_and_extract_release_tarball "${target_dir}"
  else
    log_info "No license key provided — cloning repository from ${REPO_URL}..."
    git clone "${REPO_URL}" "${target_dir}"
  fi
  chmod 755 "${target_dir}"/*.sh 2>/dev/null || true
  chmod 755 "${target_dir}/scripts"/*.sh 2>/dev/null || true
  [ -f "${target_dir}/backend/cronWrapper.js" ] && chmod 755 "${target_dir}/backend/cronWrapper.js" || true
}

PRESERVED_DATA_DIR=""
HAS_PRESERVED_ENV=0

if [ -d "${INSTALL_DIR}" ]; then
  # Check for preserved state from a non-purge uninstall (.env / metrics.db / audit log)
  if [ -f "${INSTALL_DIR}/backend/.env" ] || [ -f "${INSTALL_DIR}/backend/metrics.db" ]; then
    PRESERVED_DATA_DIR="/tmp/nexus_reinstall_preserve_$(date +%s)_$$"
    mkdir -p "${PRESERVED_DATA_DIR}"
    chmod 0700 "${PRESERVED_DATA_DIR}"
    log_info "Detected preserved NexusControl data in ${INSTALL_DIR}/backend — backing up before reinstall..."
    for f in .env metrics.db metrics.db-wal metrics.db-shm nexus_audit.log; do
      if [ -f "${INSTALL_DIR}/backend/${f}" ]; then
        cp -a "${INSTALL_DIR}/backend/${f}" "${PRESERVED_DATA_DIR}/${f}"
        [ "${f}" = ".env" ] && HAS_PRESERVED_ENV=1
      fi
    done
    log_success "Preserved data staged safely at ${PRESERVED_DATA_DIR}."
    rm -rf "${INSTALL_DIR}"
    acquire_application_source "${INSTALL_DIR}"
  else
    log_warn "Directory ${INSTALL_DIR} already exists without a valid NexusControl installation."
    if can_prompt_tty; then
      read -r -p "Wipe ${INSTALL_DIR} and perform a clean installation? [y/N]: " WIPE_CONFIRM < /dev/tty || WIPE_CONFIRM="n"
      if [[ "${WIPE_CONFIRM}" =~ ^[Yy]$ ]]; then
        rm -rf "${INSTALL_DIR}"
        acquire_application_source "${INSTALL_DIR}"
      else
        log_error "Installation aborted by user."
        exit 1
      fi
    else
      log_error "Refusing to wipe non-NexusControl directory ${INSTALL_DIR} in --non-interactive mode."
      exit 1
    fi
  fi
else
  acquire_application_source "${INSTALL_DIR}"
fi

# Restore preserved database / secrets if staged
if [ -n "${PRESERVED_DATA_DIR}" ] && [ -d "${PRESERVED_DATA_DIR}" ]; then
  log_info "Restoring preserved NexusControl state into ${INSTALL_DIR}/backend..."
  for f in .env metrics.db metrics.db-wal metrics.db-shm nexus_audit.log; do
    if [ -f "${PRESERVED_DATA_DIR}/${f}" ]; then
      cp -a "${PRESERVED_DATA_DIR}/${f}" "${INSTALL_DIR}/backend/${f}"
    fi
  done
  rm -rf "${PRESERVED_DATA_DIR}"
  chmod 0600 "${INSTALL_DIR}/backend/.env" 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/backend/.env" "${INSTALL_DIR}/.env" 2>/dev/null || true
  log_success "Preserved secrets and database restored intact."
fi

mkdir -p "${INSTALL_DIR}/.trash" "${INSTALL_DIR}/.uploads"
chmod 755 "${INSTALL_DIR}/.trash" "${INSTALL_DIR}/.uploads"

# Secure Backup Storage
log_info "Initializing secure root-only backup directory at ${BACKUP_DIR}..."
mkdir -p "${BACKUP_DIR}"
chmod 0700 "${BACKUP_DIR}"
log_success "Enforced 0700 permissions on ${BACKUP_DIR}."

# Network Tuning for WireGuard VPN
log_info "Enabling IPv4 packet forwarding for WireGuard VPN routing..."
mkdir -p /etc/sysctl.d
echo "net.ipv4.ip_forward=1" > /etc/sysctl.d/99-nexuscontrol-vpn.conf
sysctl -p /etc/sysctl.d/99-nexuscontrol-vpn.conf 2>/dev/null || sysctl -w net.ipv4.ip_forward=1 >/dev/null
log_success "Kernel IPv4 forwarding active."

# ------------------------------------------------------------------------------
# Phase 3: Configuration & Dynamic Environment Generation
# ------------------------------------------------------------------------------
log_info "Phase 3: Configuration & Environment Setup..."

SMTP_HOST=""
SMTP_PORT=""
SMTP_USER=""
SMTP_PASS=""
CLIENT_IP=""
ADMIN_PASSWORD=""

if can_prompt_tty; then
  echo "📝 Please configure your NexusControl environment:"

  if [ -z "${PANEL_DOMAIN}" ] && [ "${NO_SSL}" -eq 0 ]; then
    read -r -p "Enter Domain or Subdomain for the panel (leave blank for IP-only mode): " PANEL_DOMAIN < /dev/tty || true
  fi

  if [ -z "${ADMIN_EMAIL}" ]; then
    read -r -p "Enter Admin Email (used for Let's Encrypt SSL & alerts, optional): " ADMIN_EMAIL < /dev/tty || true
  fi

  if [ "${HAS_PRESERVED_ENV}" -eq 0 ] && [ -z "${INPUT_ADMIN_PASSWORD}" ]; then
    read -r -s -p "Enter initial password for user 'admin' (leave blank to auto-generate): " INPUT_ADMIN_PASSWORD < /dev/tty || true
    echo ""
  fi

  if [ "${HAS_PRESERVED_ENV}" -eq 0 ]; then
    read -r -p "Enter SMTP Host (leave blank to skip email alerts): " SMTP_HOST < /dev/tty || true
    if [ -n "${SMTP_HOST}" ]; then
      read -r -p "Enter SMTP Port (e.g., 587): " SMTP_PORT < /dev/tty || true
      read -r -p "Enter SMTP User: " SMTP_USER < /dev/tty || true
      read -r -s -p "Enter SMTP Password: " SMTP_PASS < /dev/tty || true
      echo ""
    fi
  fi
fi

# Determine ALLOWED_IPS
if [ "${ALLOW_ALL}" -eq 1 ]; then
  CLIENT_IP="0.0.0.0/0"
elif [ "${HAS_PRESERVED_ENV}" -eq 0 ]; then
  DETECTED_IP="$(who -m 2>/dev/null | awk '{print $NF}' | tr -d '()' || true)"
  if [[ ! "${DETECTED_IP}" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    DETECTED_IP=""
  fi

  if can_prompt_tty; then
    echo ""
    if [ -n "${DETECTED_IP}" ]; then
      echo "🌐 Detected your current client IP as: ${DETECTED_IP}"
      read -r -p "Restrict NexusControl access to ONLY this IP? (Recommended) [Y/n]: " RESTRICT_CONFIRM < /dev/tty || RESTRICT_CONFIRM="y"
      if [[ "${RESTRICT_CONFIRM}" =~ ^[Nn]$ ]]; then
        CLIENT_IP="0.0.0.0/0"
      else
        CLIENT_IP="${DETECTED_IP}"
      fi
    else
      log_warn "Could not auto-detect your client IP."
      read -r -p "Enter an IP to whitelist, or leave blank to allow all access (0.0.0.0/0): " INPUT_IP < /dev/tty || true
      CLIENT_IP="${INPUT_IP:-0.0.0.0/0}"
    fi
  else
    CLIENT_IP="${DETECTED_IP:-0.0.0.0/0}"
  fi
fi

log_info "Detecting server public IPv4 address..."
SERVER_PUBLIC_IP="$(curl -4 -sS --max-time 5 https://api.ipify.org 2>/dev/null || \
                    curl -4 -sS --max-time 5 https://ifconfig.me 2>/dev/null || \
                    hostname -I 2>/dev/null | awk '{print $1}' || \
                    echo "127.0.0.1")"

IP_ONLY_MODE=0
if [ -z "${PANEL_DOMAIN}" ]; then
  IP_ONLY_MODE=1
fi

if [ "${HAS_PRESERVED_ENV}" -eq 1 ]; then
  log_info "Preserved .env detected — keeping existing secrets and credentials intact."
  # Read existing PORT if configured
  EXISTING_PORT="$(grep -E '^PORT=' "${INSTALL_DIR}/backend/.env" 2>/dev/null | tail -n 1 | cut -d '=' -f2- | tr -d '"' | tr -d "'" || true)"
  if [[ "${EXISTING_PORT}" =~ ^[0-9]+$ ]]; then
    PANEL_PORT="${EXISTING_PORT}"
  fi
  if [ -n "${LICENSE_KEY}" ]; then
    if grep -q '^LICENSE_KEY=' "${INSTALL_DIR}/backend/.env" 2>/dev/null; then
      sed -i "s|^LICENSE_KEY=.*|LICENSE_KEY=$(env_quote "${LICENSE_KEY}")|" "${INSTALL_DIR}/backend/.env"
    else
      echo "LICENSE_KEY=$(env_quote "${LICENSE_KEY}")" >> "${INSTALL_DIR}/backend/.env"
    fi
    if grep -q '^LICENSE_SERVER_URL=' "${INSTALL_DIR}/backend/.env" 2>/dev/null; then
      sed -i "s|^LICENSE_SERVER_URL=.*|LICENSE_SERVER_URL=$(env_quote "${LICENSE_SERVER}")|" "${INSTALL_DIR}/backend/.env"
    else
      echo "LICENSE_SERVER_URL=$(env_quote "${LICENSE_SERVER}")" >> "${INSTALL_DIR}/backend/.env"
    fi
  fi
else
  ADMIN_PASSWORD="${INPUT_ADMIN_PASSWORD:-$(openssl rand -base64 14 | tr -d '/+=' | head -c 16)}"
  BIND_HOST="127.0.0.1"
  if [ "${IP_ONLY_MODE}" -eq 1 ]; then
    BIND_HOST="0.0.0.0"
  fi

  {
    echo "PORT=${PANEL_PORT}"
    echo "HOST=${BIND_HOST}"
    echo "JWT_SECRET=$(env_quote "$(openssl rand -hex 32)")"
    echo "BACKUP_ENCRYPTION_KEY=$(env_quote "$(openssl rand -hex 32)")"
    echo "ADMIN_EMAIL=$(env_quote "${ADMIN_EMAIL}")"
    echo "ADMIN_PASSWORD=$(env_quote "${ADMIN_PASSWORD}")"
    echo "ALLOWED_IPS=$(env_quote "${CLIENT_IP}")"
    echo "PUBLIC_IP=$(env_quote "${SERVER_PUBLIC_IP}")"
    echo "SERVER_PUBLIC_IP=$(env_quote "${SERVER_PUBLIC_IP}")"
    echo "SMTP_HOST=$(env_quote "${SMTP_HOST}")"
    echo "SMTP_PORT=$(env_quote "${SMTP_PORT}")"
    echo "SMTP_USER=$(env_quote "${SMTP_USER}")"
    echo "SMTP_PASS=$(env_quote "${SMTP_PASS}")"
    if [ -n "${LICENSE_KEY}" ]; then
      echo "LICENSE_KEY=$(env_quote "${LICENSE_KEY}")"
      echo "LICENSE_SERVER_URL=$(env_quote "${LICENSE_SERVER}")"
    fi
  } > "${INSTALL_DIR}/backend/.env"

  chmod 0600 "${INSTALL_DIR}/backend/.env"
  ln -sf "${INSTALL_DIR}/backend/.env" "${INSTALL_DIR}/.env" 2>/dev/null || true
  log_success "Secured environment configuration at ${INSTALL_DIR}/backend/.env (chmod 0600)."
fi

# ------------------------------------------------------------------------------
# Phase 4: Application Build & Systemd Daemon
# ------------------------------------------------------------------------------
log_info "Phase 4: Resolving Dependencies & Compiling Production Builds..."

cd "${INSTALL_DIR}/backend"
log_info "Installing backend production dependencies..."
npm install --omit=dev
if [ -d "node_modules/node-pty" ]; then
  npx --no-install node-gyp rebuild --directory=node_modules/node-pty 2>/dev/null || true
fi
if [ -d "node_modules/bcrypt" ]; then
  npx --no-install node-gyp rebuild --directory=node_modules/bcrypt 2>/dev/null || true
fi
log_success "Backend dependencies resolved."

if [ -f "${INSTALL_DIR}/frontend/dist/index.html" ] && { [ "${USED_RELEASE_TARBALL}" -eq 1 ] || [ ! -f "${INSTALL_DIR}/frontend/package.json" ]; }; then
  log_success "Pre-built frontend bundle detected (${INSTALL_DIR}/frontend/dist/index.html) — skipping npm install & Vite build."
else
  cd "${INSTALL_DIR}/frontend"
  log_info "Building frontend static assets with Vite..."
  npm install --include=dev
  npm run build
  log_success "Frontend compiled to ${INSTALL_DIR}/frontend/dist."
fi

# Systemd Service Creation
log_info "Configuring systemd service (/etc/systemd/system/nexuscontrol.service)..."
NODE_BIN="$(command -v node || echo "/usr/bin/node")"

cat > /etc/systemd/system/nexuscontrol.service <<EOF
[Unit]
Description=NexusControl Enterprise Daemon
After=network.target docker.service

[Service]
Type=simple
User=root
WorkingDirectory=${INSTALL_DIR}/backend
ExecStart=${NODE_BIN} server.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production
EnvironmentFile=-${INSTALL_DIR}/backend/.env
EnvironmentFile=-${INSTALL_DIR}/.env
LimitNOFILE=65536
StandardOutput=journal
StandardError=journal
SyslogIdentifier=nexuscontrol

[Install]
WantedBy=multi-user.target
EOF

chmod 644 /etc/systemd/system/nexuscontrol.service
systemctl daemon-reload
systemctl enable nexuscontrol
systemctl restart nexuscontrol
log_success "nexuscontrol.service enabled and started."

# ------------------------------------------------------------------------------
# Phase 5: Firewall, SELinux, Nginx Reverse Proxy & SSL
# ------------------------------------------------------------------------------
log_info "Phase 5: Configuring Firewall, SELinux, Nginx & SSL..."

# Auto-configure Firewall (UFW or firewalld)
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
  log_info "Active UFW detected — opening required NexusControl ports..."
  ufw allow 80/tcp >/dev/null 2>&1 || true
  ufw allow 443/tcp >/dev/null 2>&1 || true
  ufw allow 51820/udp >/dev/null 2>&1 || true
  if [ "${IP_ONLY_MODE}" -eq 1 ]; then
    ufw allow "${PANEL_PORT}/tcp" >/dev/null 2>&1 || true
  fi
  log_success "UFW rules updated."
elif command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
  log_info "Active firewalld detected — opening required NexusControl ports..."
  firewall-cmd --permanent --add-service=http >/dev/null 2>&1 || true
  firewall-cmd --permanent --add-service=https >/dev/null 2>&1 || true
  firewall-cmd --permanent --add-port=51820/udp >/dev/null 2>&1 || true
  if [ "${IP_ONLY_MODE}" -eq 1 ]; then
    firewall-cmd --permanent --add-port="${PANEL_PORT}/tcp" >/dev/null 2>&1 || true
  fi
  firewall-cmd --reload >/dev/null 2>&1 || true
  log_success "firewalld rules updated and reloaded."
fi

# Auto-configure SELinux on RHEL / AlmaLinux / Rocky
if command -v getenforce >/dev/null 2>&1 && [ "$(getenforce 2>/dev/null || true)" = "Enforcing" ]; then
  if command -v setsebool >/dev/null 2>&1; then
    log_info "SELinux Enforcing detected — enabling httpd_can_network_connect..."
    setsebool -P httpd_can_network_connect 1 || log_warn "Failed to set SELinux httpd_can_network_connect boolean."
    log_success "SELinux configured for Nginx upstream proxying."
  fi
fi

# Configure Nginx & optional SSL when a domain is provided
if [ "${IP_ONLY_MODE}" -eq 1 ]; then
  log_info "IP-only installation selected — skipping Nginx virtual host and Let's Encrypt SSL setup."
else
  mkdir -p /etc/nginx/conf.d
  NGINX_VHOST_PATH="/etc/nginx/conf.d/${PANEL_DOMAIN}.conf"

  # Warn without deleting brownfield default sites
  if [ -f /etc/nginx/sites-enabled/default ] || [ -f /etc/nginx/conf.d/default.conf ]; then
    log_warn "Existing Nginx default site detected. Preserving it untouched; NexusControl vHost uses server_name ${PANEL_DOMAIN}."
  fi

  cat > "${NGINX_VHOST_PATH}" <<EOF
# Managed by NexusControl Installer (PANEL_DOMAIN=${PANEL_DOMAIN})
server {
    listen 80;
    listen [::]:80;
    server_name ${PANEL_DOMAIN};
    client_max_body_size 0;

    location ^~ /.well-known/acme-challenge/ {
        allow all;
        root /var/www/html;
    }

    location /api/terminal/ws {
        proxy_pass http://127.0.0.1:${PANEL_PORT};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
    }

    location / {
        proxy_pass http://127.0.0.1:${PANEL_PORT};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
    }
}
EOF

  if nginx -t; then
    systemctl enable nginx 2>/dev/null || true
    if systemctl is-active --quiet nginx; then
      systemctl reload nginx
    else
      systemctl start nginx
    fi
    log_success "Nginx reverse proxy validated and reloaded (${NGINX_VHOST_PATH})."
  else
    log_error "Nginx configuration test failed for ${NGINX_VHOST_PATH}. Removing invalid file to protect existing sites."
    rm -f "${NGINX_VHOST_PATH}"
    exit 1
  fi

  # Optional Let's Encrypt SSL provisioning
  if [ "${NO_SSL}" -eq 1 ]; then
    log_info "Skipping Let's Encrypt SSL provisioning (--no-ssl)."
  else
    log_info "Provisioning Let's Encrypt SSL for ${PANEL_DOMAIN}..."
    CERTBOT_EMAIL_ARGS=(--register-unsafely-without-email)
    if [ -n "${ADMIN_EMAIL}" ]; then
      CERTBOT_EMAIL_ARGS=(-m "${ADMIN_EMAIL}")
    fi

    certbot --nginx -d "${PANEL_DOMAIN}" --non-interactive --agree-tos "${CERTBOT_EMAIL_ARGS[@]}" --redirect || \
      log_warn "SSL provisioning failed. Verify DNS A-record for ${PANEL_DOMAIN} points to ${SERVER_PUBLIC_IP} and ports 80/443 are reachable."

    # Ensure client_max_body_size 0; is present inside any Certbot-added 443 server block
    if [ -f "${NGINX_VHOST_PATH}" ] && grep -q "443" "${NGINX_VHOST_PATH}"; then
      if ! awk '/listen.*443/,/^[ \t]*}/' "${NGINX_VHOST_PATH}" | grep -q "client_max_body_size"; then
        sed -i '/listen.*443/a \    client_max_body_size 0;' "${NGINX_VHOST_PATH}"
        nginx -t 2>/dev/null && (systemctl reload nginx 2>/dev/null || true)
      fi
    fi
  fi
fi

# ------------------------------------------------------------------------------
# Phase 6: Post-Install Health Check & Summary
# ------------------------------------------------------------------------------
log_info "Verifying daemon health check at http://127.0.0.1:${PANEL_PORT}/health..."

HEALTHY=0
for _ in {1..15}; do
  if curl -s "http://127.0.0.1:${PANEL_PORT}/health" 2>/dev/null | grep -q '"status":"ok"'; then
    HEALTHY=1
    break
  fi
  sleep 1
done

if [ "${HEALTHY}" -eq 1 ]; then
  log_success "NexusControl Enterprise Daemon is active and healthy!"
else
  log_warn "Daemon is still initializing. Check logs with 'journalctl -u nexuscontrol -n 50'."
fi

if [ "${IP_ONLY_MODE}" -eq 1 ]; then
  DASHBOARD_URL="http://${SERVER_PUBLIC_IP}:${PANEL_PORT}"
elif [ "${NO_SSL}" -eq 1 ]; then
  DASHBOARD_URL="http://${PANEL_DOMAIN}"
else
  DASHBOARD_URL="https://${PANEL_DOMAIN}"
fi

echo ""
echo -e "${GREEN}${BOLD}"
echo "╔═════════════════════════════════════════════════════════════════════════════╗"
echo "║                  NexusControl Deployed Successfully!                        ║"
echo "╚═════════════════════════════════════════════════════════════════════════════╝"
echo -e "${NC}"
echo -e "  ${BOLD}Dashboard URL:${NC}       ${CYAN}${DASHBOARD_URL}${NC}"
echo -e "  ${BOLD}Username:${NC}            ${YELLOW}admin${NC}"
if [ "${HAS_PRESERVED_ENV}" -eq 1 ]; then
  echo -e "  ${BOLD}Password:${NC}            ${PURPLE}(preserved from existing /opt/NexusControl/backend/.env)${NC}"
else
  echo -e "  ${BOLD}Initial Password:${NC}    ${PURPLE}${ADMIN_PASSWORD}${NC}"
fi
echo ""
echo -e "  ${YELLOW}${BOLD}⚠️  CRITICAL DISASTER RECOVERY REMINDER:${NC}"
echo -e "    Back up ${BOLD}BACKUP_ENCRYPTION_KEY${NC} from ${CYAN}/opt/NexusControl/.env${NC} off-server"
echo -e "    (e.g., in a password manager). Encrypted S3/Drive archives cannot be"
echo -e "    decrypted during full-server recovery without this key."
echo ""
echo -e "  ${BOLD}Service Control & Diagnostics:${NC}"
echo -e "    Health Check:      /opt/NexusControl/health.sh"
echo -e "    Status:            systemctl status nexuscontrol"
echo -e "    Live Logs:         journalctl -u nexuscontrol -f"
echo -e "    Restart:           systemctl restart nexuscontrol"
echo -e "    Configuration:     /opt/NexusControl/backend/.env"
echo -e "    Install Log:       ${INSTALL_LOG}"
echo ""
echo -e "${GREEN}${BOLD}===============================================================================${NC}"
