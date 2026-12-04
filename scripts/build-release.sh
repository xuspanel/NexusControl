#!/usr/bin/env bash
# ==============================================================================
# NexusControl Commercial Release Packager
# Builds a clean, pre-compiled production release tarball + SHA-256 checksum
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
OUTPUT_DIR="${REPO_ROOT}/dist"

OVERRIDE_VERSION=""
DO_PUBLISH=0
LICENSE_SERVER_DIR="/opt/nexus-license-server"
LICENSE_SERVER_ADMIN_URL="http://127.0.0.1:8790/v1/admin/releases"

usage() {
  cat <<'EOF'
Usage: scripts/build-release.sh [OPTIONS]

Options:
  --version <x.y.z>    Override version detected from package.json
  --publish            Copy release tarball + .sha256 to /opt/nexus-license-server/releases/
                       and register it via POST http://127.0.0.1:8790/v1/admin/releases
  -h, --help           Show this help message and exit
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --version)
      OVERRIDE_VERSION="${2:-}"
      shift 2
      ;;
    --publish)
      DO_PUBLISH=1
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

# ------------------------------------------------------------------------------
# 1. Version Detection
# ------------------------------------------------------------------------------
if [ -n "${OVERRIDE_VERSION}" ]; then
  VERSION="${OVERRIDE_VERSION#v}"
else
  VERSION="$(node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const rootPkg = path.join(process.argv[1], "package.json");
    const backPkg = path.join(process.argv[1], "backend", "package.json");
    const file = fs.existsSync(rootPkg) ? rootPkg : backPkg;
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!pkg.version) process.exit(1);
    process.stdout.write(String(pkg.version).replace(/^v/, ""));
  ' "${REPO_ROOT}")"
fi

if [ -z "${VERSION}" ]; then
  echo "❌ ERROR: Could not determine release version from package.json." >&2
  exit 1
fi

FILENAME="nexuscontrol-v${VERSION}.tar.gz"
TARBALL_PATH="${OUTPUT_DIR}/${FILENAME}"
SHA_PATH="${TARBALL_PATH}.sha256"

echo "📦 Packaging NexusControl v${VERSION}..."

# ------------------------------------------------------------------------------
# 2. Pre-Build Frontend (Vite)
# ------------------------------------------------------------------------------
echo "🎨 Building production frontend bundle..."
(
  cd "${REPO_ROOT}/frontend"
  if [ ! -d "node_modules" ]; then
    npm install --include=dev
  fi
  npm run build
)

if [ ! -f "${REPO_ROOT}/frontend/dist/index.html" ]; then
  echo "❌ ERROR: frontend/dist/index.html is missing after build. Aborting release pack." >&2
  exit 1
fi
echo "✅ Frontend bundle verified (frontend/dist/index.html present)."

# ------------------------------------------------------------------------------
# 3. Clean Staging Directory (auto-cleaned via trap)
# ------------------------------------------------------------------------------
STAGING_DIR="$(mktemp -d)"
trap 'rm -rf "${STAGING_DIR}"' EXIT

mkdir -p "${STAGING_DIR}/backend" "${STAGING_DIR}/frontend"

# Copy backend excluding dev/runtime artifacts
tar \
  --exclude='node_modules' \
  --exclude='.env' \
  --exclude='.env.*' \
  --exclude='*.db' \
  --exclude='*.db-wal' \
  --exclude='*.db-shm' \
  --exclude='tests' \
  --exclude='coverage' \
  --exclude='*.bak*' \
  --exclude='*.log' \
  --exclude='jest.config.js' \
  -cf - -C "${REPO_ROOT}/backend" . | tar -xf - -C "${STAGING_DIR}/backend"

# Copy pre-built frontend/dist ONLY (never frontend/src or frontend/node_modules)
cp -a "${REPO_ROOT}/frontend/dist" "${STAGING_DIR}/frontend/dist"

# Copy root manifests, scripts & documentation
ROOT_FILES=(
  package.json
  install.sh
  update.sh
  health.sh
  diagnose.sh
  uninstall.sh
  logs.sh
  nexuscontrol.service
  CHANGELOG.md
  README.md
)

for f in "${ROOT_FILES[@]}"; do
  if [ -f "${REPO_ROOT}/${f}" ]; then
    cp -a "${REPO_ROOT}/${f}" "${STAGING_DIR}/${f}"
  fi
done

# Include backend/.env.example (and root .env.example) cleanly
if [ -f "${REPO_ROOT}/backend/.env.example" ]; then
  cp -a "${REPO_ROOT}/backend/.env.example" "${STAGING_DIR}/backend/.env.example"
elif [ -f "${REPO_ROOT}/.env.example" ]; then
  cp -a "${REPO_ROOT}/.env.example" "${STAGING_DIR}/backend/.env.example"
  cp -a "${REPO_ROOT}/.env.example" "${STAGING_DIR}/.env.example"
fi

# Ensure executable permissions on operational scripts
chmod +x \
  "${STAGING_DIR}/install.sh" \
  "${STAGING_DIR}/update.sh" \
  "${STAGING_DIR}/health.sh" \
  "${STAGING_DIR}/diagnose.sh" \
  "${STAGING_DIR}/uninstall.sh" 2>/dev/null || true
[ -f "${STAGING_DIR}/logs.sh" ] && chmod +x "${STAGING_DIR}/logs.sh"
[ -f "${STAGING_DIR}/backend/cronWrapper.js" ] && chmod +x "${STAGING_DIR}/backend/cronWrapper.js"

# Safety Leak Audit before tarring
LEAK_FOUND=0
if find "${STAGING_DIR}" \( -name '.env' -o -name '.git' -o -name '.github' -o -name '*.db' -o -name '*.db-wal' -o -name '*.db-shm' -o -name 'node_modules' \) | grep -q .; then
  echo "❌ SECURITY ERROR: Forbidden secret/dev artifact found in staging directory!" >&2
  find "${STAGING_DIR}" \( -name '.env' -o -name '.git' -o -name '.github' -o -name '*.db' -o -name '*.db-wal' -o -name '*.db-shm' -o -name 'node_modules' \) >&2
  LEAK_FOUND=1
fi
if [ -d "${STAGING_DIR}/frontend/src" ] || [ -d "${STAGING_DIR}/backend/tests" ]; then
  echo "❌ SECURITY ERROR: Source or test directories leaked into staging directory!" >&2
  LEAK_FOUND=1
fi
if [ "${LEAK_FOUND}" -ne 0 ]; then
  exit 1
fi

# ------------------------------------------------------------------------------
# 4. Package Tarball & Generate SHA-256 Checksum
# ------------------------------------------------------------------------------
mkdir -p "${OUTPUT_DIR}"
rm -f "${TARBALL_PATH}" "${SHA_PATH}"

tar -czf "${TARBALL_PATH}" -C "${STAGING_DIR}" .

SHA256="$(sha256sum "${TARBALL_PATH}" | awk '{print $1}')"
printf '%s  %s\n' "${SHA256}" "${FILENAME}" > "${SHA_PATH}"

SIZE_HUMAN="$(du -h "${TARBALL_PATH}" | awk '{print $1}')"

echo ""
echo "================================================================================"
echo "✅ Release artifact built successfully!"
echo "   Version:  v${VERSION}"
echo "   Archive:  ${TARBALL_PATH}"
echo "   Checksum: ${SHA_PATH}"
echo "   Size:     ${SIZE_HUMAN}"
echo "   SHA-256:  ${SHA256}"
echo "================================================================================"

# ------------------------------------------------------------------------------
# 5. Optional Publish to Local License Server
# ------------------------------------------------------------------------------
if [ "${DO_PUBLISH}" -eq 1 ]; then
  echo ""
  echo "🚀 Publishing v${VERSION} to ${LICENSE_SERVER_DIR}..."

  RELEASES_DIR="${LICENSE_SERVER_DIR}/releases"
  ENV_FILE="${LICENSE_SERVER_DIR}/.env"

  if [ ! -f "${ENV_FILE}" ]; then
    echo "❌ ERROR: License server env file not found at ${ENV_FILE}." >&2
    exit 1
  fi

  mkdir -p "${RELEASES_DIR}"
  cp -f "${TARBALL_PATH}" "${RELEASES_DIR}/${FILENAME}"
  cp -f "${SHA_PATH}" "${RELEASES_DIR}/${FILENAME}.sha256"
  cp -f "${REPO_ROOT}/install.sh" "${RELEASES_DIR}/install.sh"

  if id nexuslicense >/dev/null 2>&1; then
    chown nexuslicense:nexuslicense \
      "${RELEASES_DIR}/${FILENAME}" \
      "${RELEASES_DIR}/${FILENAME}.sha256" \
      "${RELEASES_DIR}/install.sh"
  fi
  chmod 0644 \
    "${RELEASES_DIR}/${FILENAME}" \
    "${RELEASES_DIR}/${FILENAME}.sha256" \
    "${RELEASES_DIR}/install.sh"

  ADMIN_API_KEY="$(grep -E '^ADMIN_API_KEY=' "${ENV_FILE}" | tail -n 1 | cut -d= -f2- | tr -d "\"'\r\n ")"
  if [ -z "${ADMIN_API_KEY}" ]; then
    echo "❌ ERROR: ADMIN_API_KEY not found in ${ENV_FILE}." >&2
    exit 1
  fi

  CLEAN_VERSION="${VERSION#v}"
  PAYLOAD="$(node -e '
    process.stdout.write(JSON.stringify({
      version: String(process.argv[1]).replace(/^v/, ""),
      filename: process.argv[2],
      sha256: process.argv[3],
      isLatest: true
    }));
  ' "${CLEAN_VERSION}" "${FILENAME}" "${SHA256}")"

  RESP_FILE="$(mktemp)"
  HTTP_STATUS="$(curl -sS -o "${RESP_FILE}" -w '%{http_code}' -X POST "${LICENSE_SERVER_ADMIN_URL}" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${ADMIN_API_KEY}" \
    -d "${PAYLOAD}" || echo "000")"
  PUBLISH_RES="$(cat "${RESP_FILE}" 2>/dev/null || true)"
  rm -f "${RESP_FILE}"

  if [ "${HTTP_STATUS}" != "200" ] && [ "${HTTP_STATUS}" != "201" ]; then
    echo "❌ ERROR: Failed to register release v${CLEAN_VERSION} (HTTP ${HTTP_STATUS})." >&2
    if [ -n "${PUBLISH_RES}" ]; then
      echo "   Server response: ${PUBLISH_RES}" >&2
    fi
    exit 1
  fi

  echo "✅ Published release v${CLEAN_VERSION} to license server (HTTP ${HTTP_STATUS}):"
  echo "   ${PUBLISH_RES}"
fi
