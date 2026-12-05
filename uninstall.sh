#!/usr/bin/env bash
# ==============================================================================
# NexusControl Uninstall Script
# ==============================================================================

set -euo pipefail

if [ "${EUID:-$(id -u)}" -ne 0 ]; then
  echo "❌ ERROR: uninstall.sh must be run as root (or with sudo)." >&2
  exit 1
fi

INSTALL_DIR="/opt/NexusControl"
ENV_FILE="${INSTALL_DIR}/backend/.env"

# Detect configured backend port from .env (default 8787)
PANEL_PORT="8787"
if [ -f "${ENV_FILE}" ]; then
  PARSED_PORT="$(grep -E '^PORT=' "${ENV_FILE}" 2>/dev/null | tail -n 1 | cut -d '=' -f2- | tr -d '"' | tr -d "'" || true)"
  if [[ "${PARSED_PORT}" =~ ^[0-9]+$ ]]; then
    PANEL_PORT="${PARSED_PORT}"
  fi
fi

echo "⚠️  WARNING: You are about to uninstall NexusControl."
read -r -p "Are you sure you want to proceed? [y/N]: " CONFIRM_UNINSTALL < /dev/tty
if [[ ! "${CONFIRM_UNINSTALL}" =~ ^[Yy]$ ]]; then
  echo "Uninstall canceled."
  exit 0
fi

echo "🛑 Stopping and disabling systemd service..."
systemctl stop nexuscontrol 2>/dev/null || true
systemctl disable nexuscontrol 2>/dev/null || true
rm -f /etc/systemd/system/nexuscontrol.service
systemctl daemon-reload 2>/dev/null || true

echo "🧹 Detecting and removing NexusControl Nginx configuration..."
REMOVED_NGINX=0
for conf in /etc/nginx/conf.d/*.conf /etc/nginx/sites-enabled/* /etc/nginx/sites-available/*; do
  [ -e "${conf}" ] || continue
  BASENAME="$(basename "${conf}")"
  if [ "${BASENAME}" = "nexuscontrol.conf" ] || \
     grep -q "Managed by NexusControl Installer" "${conf}" 2>/dev/null || \
     grep -qE "proxy_pass[[:space:]]+http://127\.0\.0\.1:${PANEL_PORT}(/|;|$)" "${conf}" 2>/dev/null; then
    echo "   Removing ${conf}"
    rm -f "${conf}"
    REMOVED_NGINX=1
  fi
done

if [ "${REMOVED_NGINX}" -eq 1 ] && command -v nginx >/dev/null 2>&1; then
  if nginx -t 2>/dev/null; then
    systemctl reload nginx 2>/dev/null || systemctl restart nginx 2>/dev/null || true
    echo "✅ Nginx configuration validated and reloaded."
  else
    echo "⚠️  WARNING: 'nginx -t' reported an issue with remaining Nginx sites. Please inspect /etc/nginx/."
  fi
fi

# Remove WireGuard sysctl drop-in
rm -f /etc/sysctl.d/99-nexuscontrol-vpn.conf

read -r -p "🚨 Do you want to PURGE ALL DATA? This deletes SQLite DB, .env keys, WireGuard VPN config, and ALL backups. [y/N]: " PURGE_DATA < /dev/tty
if [[ "${PURGE_DATA}" =~ ^[Yy]$ ]]; then
  echo "🔥 Purging all NexusControl data..."
  rm -rf "${INSTALL_DIR}"
  rm -rf /opt/nexus_backups
  rm -rf /opt/NexusControl_backups
  wg-quick down wg0 2>/dev/null || true
  rm -f /etc/wireguard/wg0.conf
  echo "✅ NexusControl and all associated data have been completely removed."
else
  echo "📦 Removing application files while preserving databases, .env keys, backups, and VPN configs..."
  if [ -d "${INSTALL_DIR}" ]; then
    find "${INSTALL_DIR}" -mindepth 1 -maxdepth 1 ! -name 'backend' -exec rm -rf {} +
    if [ -d "${INSTALL_DIR}/backend" ]; then
      find "${INSTALL_DIR}/backend" -mindepth 1 -maxdepth 1 \
        ! -name '.env' \
        ! -name 'metrics.db' \
        ! -name 'metrics.db-wal' \
        ! -name 'metrics.db-shm' \
        ! -name 'nexus_audit.log' \
        -exec rm -rf {} +
    fi
  fi
  echo "✅ NexusControl uninstalled. User data preserved in ${INSTALL_DIR}/backend and /opt/nexus_backups."
fi
