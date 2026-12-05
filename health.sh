#!/usr/bin/env bash
# ==============================================================================
# NexusControl Health Monitor
# ==============================================================================

set -u

STATUS=0
ENV_FILE="/opt/NexusControl/backend/.env"
PANEL_PORT="8787"

# Read configured PORT dynamically from backend/.env (default 8787)
if [ -f "${ENV_FILE}" ]; then
  PARSED_PORT="$(grep -E '^PORT=' "${ENV_FILE}" 2>/dev/null | tail -n 1 | cut -d '=' -f2- | tr -d '"' | tr -d "'" || true)"
  if [[ "${PARSED_PORT}" =~ ^[0-9]+$ ]]; then
    PANEL_PORT="${PARSED_PORT}"
  fi
fi

echo "🏥 Checking NexusControl Health..."

# 1. Check Systemd Daemon
if ! systemctl is-active --quiet nexuscontrol; then
  echo "❌ ERROR: nexuscontrol.service is DOWN."
  STATUS=1
fi

# 2. Check Nginx Reverse Proxy (only required when a NexusControl Nginx vHost is configured)
HAS_NGINX_CONFIG=0
for conf in /etc/nginx/conf.d/*.conf /etc/nginx/sites-enabled/*; do
  [ -f "${conf}" ] || continue
  BASENAME="$(basename "${conf}")"
  if [ "${BASENAME}" = "nexuscontrol.conf" ] || \
     grep -q "Managed by NexusControl Installer" "${conf}" 2>/dev/null || \
     grep -qE "proxy_pass[[:space:]]+http://127\.0\.0\.1:${PANEL_PORT}(/|;|$)" "${conf}" 2>/dev/null; then
    HAS_NGINX_CONFIG=1
    break
  fi
done

if [ "${HAS_NGINX_CONFIG}" -eq 1 ]; then
  if ! systemctl is-active --quiet nginx; then
    echo "❌ ERROR: nginx.service is DOWN."
    STATUS=1
  fi
fi

# 3. Check HTTP Health Endpoint
if ! curl -s -f --max-time 5 "http://127.0.0.1:${PANEL_PORT}/health" >/dev/null; then
  echo "❌ ERROR: Backend API /health endpoint on port ${PANEL_PORT} is unresponsive."
  STATUS=1
fi

if [ "${STATUS}" -eq 0 ]; then
  echo "✅ ALL SYSTEMS GO: NexusControl is healthy."
fi

exit "${STATUS}"
