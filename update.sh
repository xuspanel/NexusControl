#!/usr/bin/env bash
# ==============================================================================
# NexusControl Safe Update & Migration Script
# ==============================================================================

set -euo pipefail

# Ensure full binary search path
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"

# Root privilege check
if [ "${EUID:-$(id -u)}" -ne 0 ]; then
  echo "❌ ERROR: update.sh must be run as root (or with sudo)." >&2
  exit 1
fi

INSTALL_DIR="/opt/NexusControl"
UPDATE_LOG="${INSTALL_DIR}/update.log"

# Log everything to update.log for debugging
exec > >(tee -a "${UPDATE_LOG}") 2>&1
trap 'echo "❌ Update failed at line ${LINENO}: ${BASH_COMMAND} (see ${UPDATE_LOG})" >&2' ERR

echo "=== Update started at $(date) ==="

export DEBIAN_FRONTEND=noninteractive
export CI=true

# Helper: Safely inject new environment variables without overwriting existing ones
ensure_env_var() {
  local key="$1"
  local default_value="$2"
  local env_file="${INSTALL_DIR}/backend/.env"

  if [ -f "${env_file}" ]; then
    if ! grep -q "^${key}=" "${env_file}"; then
      echo "${key}=\"${default_value}\"" >> "${env_file}"
      echo "➕ Migrated missing config: ${key}"
    fi
  fi
}

echo "🔄 Initiating NexusControl Update..."

# [SAFETY GUARD] Pre-Update Backup
DO_BACKUP="y"
if [ -t 0 ] && [ -r /dev/tty ] && [ -w /dev/tty ]; then
  read -r -p "📦 Do you want to create a safe backup of your data before updating? [Y/n]: " DO_BACKUP < /dev/tty || DO_BACKUP="y"
fi

BACKUP_FILE=""
if [[ ! "${DO_BACKUP}" =~ ^[Nn]$ ]]; then
  echo "⏳ Creating state backup..."
  mkdir -p /opt/NexusControl_backups
  chmod 0700 /opt/NexusControl_backups
  TIMESTAMP="$(date +"%Y%m%d_%H%M%S")"
  BACKUP_FILE="/opt/NexusControl_backups/nexus_preupdate_${TIMESTAMP}.tar.gz"

  # Exclude heavy transient directories at any depth (backend/node_modules, frontend/node_modules, .git, appdata, etc.)
  tar \
    --exclude='*/node_modules' \
    --exclude='*/.git' \
    --exclude='*/.uploads' \
    --exclude='*/.trash' \
    --exclude='*/appdata' \
    --exclude='*/frontend/dist' \
    -czf "${BACKUP_FILE}" -C /opt NexusControl 2>/dev/null || true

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
  echo "❌ ERROR: Backend dependency installation failed! Aborting update."
  exit 1
fi

echo "🎨 Rebuilding Frontend UI..."
# Explicitly include dev dependencies for the Vite build step, bypassing NODE_ENV=production
if ! (cd "${INSTALL_DIR}/frontend" && npm install --include=dev && npm run build); then
  echo "❌ ERROR: Frontend build failed! Aborting update to prevent a broken state."
  echo "Please check available RAM/swap or run 'cd /opt/NexusControl/frontend && npm run build' manually."
  exit 1
fi

cd "${INSTALL_DIR}"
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
  echo "✅ Update Complete! NexusControl is running the latest version."
else
  echo "❌ ERROR: Post-update health check failed!" >&2
  "${INSTALL_DIR}/health.sh" || true
  echo "" >&2
  echo "🛠️  ROLLBACK INSTRUCTIONS:" >&2
  echo "  1. Inspect logs:   journalctl -u nexuscontrol -n 50 --no-pager" >&2
  if [ "${PREV_COMMIT}" != "unknown" ]; then
    echo "  2. Revert code:    cd ${INSTALL_DIR} && git reset --hard ${PREV_COMMIT} && systemctl restart nexuscontrol" >&2
  fi
  if [ -n "${BACKUP_FILE}" ] && [ -f "${BACKUP_FILE}" ]; then
    echo "  3. Restore state:  tar -xzf ${BACKUP_FILE} -C /opt && systemctl restart nexuscontrol" >&2
  fi
  exit 1
fi
