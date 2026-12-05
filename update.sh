#!/usr/bin/env bash
# ==============================================================================
# NexusControl Safe Update & Migration Script
# Supports Commercial Release Tarballs (via LICENSE_KEY) & Git Dev Fallback
# ==============================================================================

set -euo pipefail

# Ensure full binary search path
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"

FORCE_UPDATE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --force|-f)
      FORCE_UPDATE=1
      shift
      ;;
    -h|--help)
      echo "Usage: update.sh [--force]"
      exit 0
      ;;
    *)
      echo "❌ Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

# Root privilege check
if [ "${EUID:-$(id -u)}" -ne 0 ]; then
  echo "❌ ERROR: update.sh must be run as root (or with sudo)." >&2
  exit 1
fi

INSTALL_DIR="/opt/NexusControl"
ENV_FILE="${INSTALL_DIR}/backend/.env"
UPDATE_LOG="${INSTALL_DIR}/update.log"

# Log everything to update.log for debugging
exec > >(tee -a "${UPDATE_LOG}") 2>&1
trap 'echo "❌ Update failed at line ${LINENO}: ${BASH_COMMAND} (see ${UPDATE_LOG})" >&2' ERR

echo "=== Update started at $(date) ==="

export DEBIAN_FRONTEND=noninteractive
export CI=true

# Helper: Read key from backend/.env stripping surrounding quotes
read_env_var() {
  local key="$1"
  local fallback="${2:-}"
  if [ -f "${ENV_FILE}" ]; then
    local raw
    raw="$(grep -E "^${key}=" "${ENV_FILE}" 2>/dev/null | tail -n 1 | cut -d '=' -f2- | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//" || true)"
    if [ -n "${raw}" ]; then
      printf '%s' "${raw}"
      return 0
    fi
  fi
  printf '%s' "${fallback}"
}

# Helper: Safely inject new environment variables without overwriting existing ones
ensure_env_var() {
  local key="$1"
  local default_value="$2"

  if [ -f "${ENV_FILE}" ]; then
    if ! grep -q "^${key}=" "${ENV_FILE}"; then
      echo "${key}=\"${default_value}\"" >> "${ENV_FILE}"
      echo "➕ Migrated missing config: ${key}"
    fi
  fi
}

# Helper: Extract license_id from NX1.* token for X-License-Key header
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

# Helper: Read currently installed SemVer
get_installed_version() {
  node -e '
    const fs = require("node:fs");
    const rootPkg = "/opt/NexusControl/package.json";
    const backPkg = "/opt/NexusControl/backend/package.json";
    const f = fs.existsSync(rootPkg) ? rootPkg : backPkg;
    if (!fs.existsSync(f)) process.exit(0);
    const pkg = JSON.parse(fs.readFileSync(f, "utf8"));
    process.stdout.write(String(pkg.version || "").replace(/^v/, ""));
  ' 2>/dev/null || true
}

# Helper: Create pre-update snapshot of /opt/NexusControl (excluding heavy transient folders)
create_preupdate_snapshot() {
  mkdir -p /opt/NexusControl_backups
  chmod 0700 /opt/NexusControl_backups
  local ts backup_path
  ts="$(date +"%Y%m%d_%H%M%S")"
  backup_path="/opt/NexusControl_backups/nexus_preupdate_${ts}.tar.gz"

  tar \
    --exclude='*/node_modules' \
    --exclude='*/.git' \
    --exclude='*/.uploads' \
    --exclude='*/.trash' \
    --exclude='*/appdata' \
    -czf "${backup_path}" -C /opt NexusControl 2>/dev/null || true

  printf '%s' "${backup_path}"
}

LICENSE_KEY="$(read_env_var "LICENSE_KEY" "")"
LICENSE_SERVER="$(read_env_var "LICENSE_SERVER_URL" "https://license.xus.me")"
LICENSE_SERVER="${LICENSE_SERVER%/}"

echo "🔄 Initiating NexusControl Update..."

USE_TARBALL_MODE=0
if [ -n "${LICENSE_KEY}" ] || [ ! -d "${INSTALL_DIR}/.git" ]; then
  USE_TARBALL_MODE=1
fi

BACKUP_FILE=""
PREV_COMMIT="unknown"

if [ "${USE_TARBALL_MODE}" -eq 1 ]; then
  # ============================================================================
  # COMMERCIAL TARBALL SELF-UPDATE FLOW
  # ============================================================================
  if [ -z "${LICENSE_KEY}" ]; then
    echo "❌ ERROR: No LICENSE_KEY found in ${ENV_FILE} and no .git checkout exists." >&2
    echo "   Set LICENSE_KEY in ${ENV_FILE} or activate a license under Settings -> License & Billing." >&2
    exit 1
  fi

  CURRENT_VERSION="$(get_installed_version)"
  HEADER_KEY="$(resolve_license_header_key "${LICENSE_KEY}")"

  echo "🔎 Checking latest commercial release from ${LICENSE_SERVER}/v1/releases/latest (installed: v${CURRENT_VERSION:-unknown})..."
  META_JSON="$(curl -fsSL \
    -H "X-License-Key: ${HEADER_KEY}" \
    -H "Accept: application/json" \
    "${LICENSE_SERVER}/v1/releases/latest")"

  PARSED_META="$(node -e '
    const data = JSON.parse(process.argv[1]);
    if (!data.version || !data.sha256) {
      console.error("Release metadata missing version or sha256.");
      process.exit(1);
    }
    const dl = data.downloadUrl || "";
    process.stdout.write([String(data.version).replace(/^v/, ""), String(data.sha256).toLowerCase(), dl].join("\t"));
  ' "${META_JSON}")"

  IFS=$'\t' read -r REMOTE_VERSION EXPECTED_SHA256 DOWNLOAD_URL_RAW <<< "${PARSED_META}"

  if [ -n "${CURRENT_VERSION}" ] && [ "${REMOTE_VERSION}" = "${CURRENT_VERSION}" ] && [ "${FORCE_UPDATE}" -eq 0 ]; then
    echo "✅ NexusControl is already up to date (v${CURRENT_VERSION}). Use --force to reinstall."
    exit 0
  fi

  if [[ "${DOWNLOAD_URL_RAW}" =~ ^https?:// ]]; then
    DOWNLOAD_URL="${DOWNLOAD_URL_RAW}"
  else
    DOWNLOAD_URL="${LICENSE_SERVER}/v1/releases/download/${REMOTE_VERSION}"
  fi

  # Download & verify BEFORE touching the live installation directory
  TMP_WORK="$(mktemp -d)"
  trap 'rm -rf "${TMP_WORK:-}"' EXIT
  TMP_TAR="${TMP_WORK}/nexuscontrol-v${REMOTE_VERSION}.tar.gz"
  TMP_HEADERS="${TMP_WORK}/response.headers"

  echo "⬇️  Downloading NexusControl v${REMOTE_VERSION}..."
  curl -fsSL \
    -H "X-License-Key: ${HEADER_KEY}" \
    -D "${TMP_HEADERS}" \
    -o "${TMP_TAR}" \
    "${DOWNLOAD_URL}"

  ACTUAL_SHA256="$(sha256sum "${TMP_TAR}" | awk '{print tolower($1)}')"
  HEADER_SHA256="$(grep -i '^X-Checksum-SHA256:' "${TMP_HEADERS}" 2>/dev/null | tail -n 1 | cut -d ':' -f2- | tr -d '[:space:]\r' | tr '[:upper:]' '[:lower:]' || true)"

  if [ "${ACTUAL_SHA256}" != "${EXPECTED_SHA256}" ]; then
    echo "❌ ERROR: SHA-256 checksum mismatch! Expected ${EXPECTED_SHA256}, got ${ACTUAL_SHA256}. Aborting update." >&2
    exit 1
  fi

  if [ -n "${HEADER_SHA256}" ] && [ "${ACTUAL_SHA256}" != "${HEADER_SHA256}" ]; then
    echo "❌ ERROR: X-Checksum-SHA256 header mismatch! Header ${HEADER_SHA256}, actual ${ACTUAL_SHA256}. Aborting update." >&2
    exit 1
  fi
  echo "✅ SHA-256 verified (${ACTUAL_SHA256})."

  # Create pre-update snapshot before extracting
  echo "⏳ Creating pre-update snapshot (preserving backend/.env and metrics.db*)..."
  BACKUP_FILE="$(create_preupdate_snapshot)"
  echo "✅ Pre-update snapshot secured at: ${BACKUP_FILE}"

  # Extract new release over /opt/NexusControl without overwriting secrets or databases
  echo "📦 Extracting NexusControl v${REMOTE_VERSION}..."
  tar \
    --exclude='./backend/.env' \
    --exclude='backend/.env' \
    --exclude='./backend/metrics.db*' \
    --exclude='backend/metrics.db*' \
    -xzf "${TMP_TAR}" -C "${INSTALL_DIR}"

  chmod 755 "${INSTALL_DIR}"/*.sh 2>/dev/null || true
  chmod 755 "${INSTALL_DIR}/scripts"/*.sh 2>/dev/null || true
  [ -f "${INSTALL_DIR}/backend/cronWrapper.js" ] && chmod 755 "${INSTALL_DIR}/backend/cronWrapper.js" || true

  rm -rf "${TMP_WORK}"
  TMP_WORK=""

  echo "⚙️  Updating Backend Production Dependencies..."
  if ! (cd "${INSTALL_DIR}/backend" && npm install --omit=dev); then
    echo "❌ ERROR: Backend dependency installation failed! Rolling back..." >&2
    if [ -n "${BACKUP_FILE}" ] && [ -f "${BACKUP_FILE}" ]; then
      tar --exclude='NexusControl/backend/.env' --exclude='NexusControl/backend/metrics.db*' -xzf "${BACKUP_FILE}" -C /opt || true
      (cd "${INSTALL_DIR}/backend" && npm install --omit=dev) || true
      systemctl restart nexuscontrol || true
    fi
    exit 1
  fi

  echo "✅ Pre-built frontend assets installed (skipped Vite build)."

else
  # ============================================================================
  # GIT DEV WORKFLOW FALLBACK (No LICENSE_KEY & .git exists)
  # ============================================================================
  DO_BACKUP="y"
  if [ -t 0 ] && [ -r /dev/tty ] && [ -w /dev/tty ]; then
    read -r -p "📦 Do you want to create a safe backup of your data before updating? [Y/n]: " DO_BACKUP < /dev/tty || DO_BACKUP="y"
  fi

  if [[ ! "${DO_BACKUP}" =~ ^[Nn]$ ]]; then
    echo "⏳ Creating state backup..."
    BACKUP_FILE="$(create_preupdate_snapshot)"
    echo "✅ Backup secured at: ${BACKUP_FILE}"
  else
    echo "⏭️  Skipping pre-update backup..."
  fi

  cd "${INSTALL_DIR}"
  PREV_COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo 'unknown')"

  echo "📦 Pulling latest codebase from origin/main (current: ${PREV_COMMIT})..."
  git stash --quiet 2>/dev/null || true
  git pull origin main --force

  echo "⚙️  Updating Backend Dependencies..."
  if ! (cd "${INSTALL_DIR}/backend" && npm install --omit=dev); then
    echo "❌ ERROR: Backend dependency installation failed! Aborting update." >&2
    exit 1
  fi

  echo "🎨 Rebuilding Frontend UI..."
  if ! (cd "${INSTALL_DIR}/frontend" && npm install --include=dev && npm run build); then
    echo "❌ ERROR: Frontend build failed! Aborting update to prevent a broken state." >&2
    echo "Please check available RAM/swap or run 'cd /opt/NexusControl/frontend && npm run build' manually." >&2
    exit 1
  fi
fi

# ==============================================================================
# Smart Infrastructure Migrations & Service Restart
# ==============================================================================
cd "${INSTALL_DIR}"
chmod 755 "${INSTALL_DIR}"/*.sh 2>/dev/null || true
chmod 755 "${INSTALL_DIR}/scripts"/*.sh 2>/dev/null || true
[ -f "${INSTALL_DIR}/backend/cronWrapper.js" ] && chmod 755 "${INSTALL_DIR}/backend/cronWrapper.js" || true
echo "🔧 Running Smart Infrastructure Migrations..."

# 1. Ensure iptables is installed (Required for AlmaLinux/RHEL WireGuard support)
if ! command -v iptables >/dev/null 2>&1; then
  echo "📦 Installing missing dependency: iptables..."
  dnf install -y iptables 2>/dev/null || apt-get install -y iptables 2>/dev/null || true
fi

# 2. Safely inject PUBLIC_IP and SERVER_PUBLIC_IP if upgrading from an older version
SERVER_PUBLIC_IP="$(curl -4 -sS --max-time 5 https://api.ipify.org 2>/dev/null || curl -4 -sS --max-time 5 https://ifconfig.me 2>/dev/null || echo "127.0.0.1")"
ensure_env_var "PUBLIC_IP" "${SERVER_PUBLIC_IP}"
ensure_env_var "SERVER_PUBLIC_IP" "${SERVER_PUBLIC_IP}"

# 3. WireGuard interface migration (Only touches it if 'eth0' is hardcoded)
if [ -f "/etc/wireguard/wg0.conf" ] && grep -q "eth0" "/etc/wireguard/wg0.conf"; then
  DEFAULT_IFACE="$(ip route ls default | awk '{print $5}' | head -n 1 || true)"
  if [ -n "${DEFAULT_IFACE}" ] && [ "${DEFAULT_IFACE}" != "eth0" ]; then
    echo "🔄 Migrating WireGuard config to use dynamic interface: ${DEFAULT_IFACE}..."
    wg-quick down wg0 2>/dev/null || true
    sed -i "s/eth0/${DEFAULT_IFACE}/g" /etc/wireguard/wg0.conf
    wg-quick up wg0 2>/dev/null || true
  fi
fi

echo "🚀 Restarting NexusControl Daemon..."
systemctl daemon-reload 2>/dev/null || true
systemctl restart nexuscontrol

echo "🏥 Running post-update health check..."
HEALTH_OK=0
for _ in {1..10}; do
  if "${INSTALL_DIR}/health.sh" >/dev/null 2>&1; then
    HEALTH_OK=1
    break
  fi
  sleep 1
done

if [ "${HEALTH_OK}" -eq 1 ]; then
  "${INSTALL_DIR}/health.sh"
  echo "✅ Update Complete! NexusControl is running v$(get_installed_version)."
else
  echo "❌ ERROR: Post-update health check failed!" >&2
  "${INSTALL_DIR}/health.sh" || true

  if [ "${USE_TARBALL_MODE}" -eq 1 ] && [ -n "${BACKUP_FILE}" ] && [ -f "${BACKUP_FILE}" ]; then
    echo "⏪ Automatically rolling back from pre-update snapshot ${BACKUP_FILE}..." >&2
    tar \
      --exclude='NexusControl/backend/.env' \
      --exclude='NexusControl/backend/metrics.db*' \
      -xzf "${BACKUP_FILE}" -C /opt || true
    chmod 755 "${INSTALL_DIR}"/*.sh 2>/dev/null || true
    chmod 755 "${INSTALL_DIR}/scripts"/*.sh 2>/dev/null || true
    (cd "${INSTALL_DIR}/backend" && npm install --omit=dev) || true
    systemctl restart nexuscontrol || true
    sleep 2
    if "${INSTALL_DIR}/health.sh" >/dev/null 2>&1; then
      echo "✅ Automatic rollback succeeded — NexusControl restored to previous healthy version." >&2
    else
      echo "⚠️  Rollback attempted, but health check still failed. Inspect: journalctl -u nexuscontrol -n 50 --no-pager" >&2
    fi
  else
    echo "" >&2
    echo "🛠️  ROLLBACK INSTRUCTIONS:" >&2
    echo "  1. Inspect logs:   journalctl -u nexuscontrol -n 50 --no-pager" >&2
    if [ "${PREV_COMMIT}" != "unknown" ]; then
      echo "  2. Revert code:    cd ${INSTALL_DIR} && git reset --hard ${PREV_COMMIT} && systemctl restart nexuscontrol" >&2
    fi
    if [ -n "${BACKUP_FILE}" ] && [ -f "${BACKUP_FILE}" ]; then
      echo "  3. Restore state:  tar -xzf ${BACKUP_FILE} -C /opt && systemctl restart nexuscontrol" >&2
    fi
  fi
  exit 1
fi
