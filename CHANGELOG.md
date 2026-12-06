# Changelog

All notable changes to NexusControl will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.16.4] - 2026-12-07

### UI & Design
- **Precision Infrastructure Theme:** Aligned the application shell, Dark/Light surfaces, and typography with unified obsidian/alabaster tokens and 1px hairline borders.
- **Terminal & Editor Polish:** Updated Xterm.js, VirtualTouchBar, and Monaco Editor dark themes with high-contrast cyan accents and JetBrains Mono.
- **Unified Brand Mark:** Added the new geometric NexusControl logo and matching browser favicon.

## [1.16.3] - 2026-12-05

### Fixed & Improved
- **Installer & Updater Permissions:** Enforced executable permissions (`+x`) across all lifecycle scripts during installs, updates, and release packaging.
- **Startup Reliability:** Improved non-blocking startup synchronization and offline resilience.

## [1.16.2] - 2026-12-05

### Performance, Reliability & Plan Management
- **Pre-built Production Bundles:** Faster installations and updates with zero on-server frontend compilation (ideal for low-RAM VPS instances).
- **Hardened Self-Updater:** Added SHA-256 artifact verification and automatic rollback protection if post-update health checks fail.
- **Plan & Server Management:** Added **Settings → License & Billing** for viewing active plan status and managing server migrations.

## [1.16.1] - 2026-12-03

### Installer, Lifecycle Scripts & Packaging Hardening
- **Hardened Installer (`install.sh`):** Moved root privilege check before redirects, added `/var/log/nexuscontrol-install.log` logging with an `ERR` trap, pre-flight systemd/disk/RAM checks (with interactive 2 GB swapfile creation on `< 1.5 GB` RAM hosts), full non-interactive CLI flags (`--domain`, `--email`, `--password`, `--port`, `--allow-all`, `--no-ssl`, `--no-docker`, `--non-interactive`), and IP-only installation support (`HOST=0.0.0.0`).
- **OS, DNF5, Firewall, SELinux & Nginx Fixes (`install.sh`):** Fixed Docker CE repository installation on AlmaLinux 10 / DNF5 (`dnf config-manager addrepo --from-repofile=...`), auto-opened required ports (`80/tcp`, `443/tcp`, `51820/udp`, or custom `--port`) on active `ufw`/`firewalld`, enabled SELinux `httpd_can_network_connect` on Enforcing RHEL/AlmaLinux/Rocky hosts, added SSE/WebSocket Nginx proxy directives (`proxy_buffering off`, `86400s` timeouts, `X-Forwarded-Proto`), validated with `nginx -t` without clobbering brownfield default sites, supported `--register-unsafely-without-email` Certbot fallback, safely quoted `.env` values, preserved existing `.env`/`metrics.db` on reinstall, corrected post-install banner to print `Username: admin`, and added an off-server `BACKUP_ENCRYPTION_KEY` reminder.
- **Hardened Lifecycle Scripts (`update.sh`, `uninstall.sh`, `health.sh`):** Added `set -euo pipefail`, root checks, `*/node_modules` pre-update tar exclusions, dynamic Nginx vHost detection/removal in `uninstall.sh`, dynamic `PORT` parsing in `health.sh`, `.env.example`, and synced `nexuscontrol.service`.

## [1.16.0] - 2026-12-03

### Backup Engine Security & Concurrency Hardening
- **Cloud Credential Encryption at Rest (`backend/backupCrypto.js`, `s3Replication.js`, `gdriveReplication.js`):** Added `backupCrypto.js` (`AES-256-GCM`, `enc:v1:<iv>:<tag>:<data>` format with transparent legacy plaintext migration) to encrypt `s3_configs.secret_key` and `gdrive_configs` (`client_secret`, `refresh_token`) at rest in SQLite.
- **Shell-Free Isolated DB Hot-Dumps (`backend/dbBackupAdapter.js`):** Rewrote database hot-dumping to eliminate `exec()` shell interpolation (using `execFileSync` + streaming `spawn`) with isolated `0700` per-run dump directories (`/tmp/nexus_db_dumps_<ts>_<rand>`) and structured warning logs.
- **Concurrency Locking & Path Safety Guards (`backend/backupEngine.js`, `backend/scheduler.js`):** Added in-flight backup execution locking (`409 Conflict` / `BACKUP_IN_PROGRESS` and cron overlap skip-with-log) plus `validateSafePath()` path-traversal and sensitive-file guards blocking relative paths, `..`, null bytes, `/etc/shadow`, `/etc/gshadow`, `/proc`, `/sys`, and `/dev`.

### Native Zero-Dependency SigV4 S3 Client & Two-Way Sync
- **Zero-SDK Node.js 22 AWS SigV4 Client (`backend/s3Replication.js`, `backend/package.json`):** Uninstalled `@aws-sdk/client-s3` (25 packages removed) and rewrote `s3Replication.js` using native `node:crypto` + `node:http`/`node:https` supporting streaming `PUT` (`UNSIGNED-PAYLOAD`), `ListObjectsV2`, streaming `GET` download (atomic `.part` rename), and `DELETE`.
- **Multi-Provider Addressing & Multi-Server Prefixes:** Added configurable **Key Prefix** (`prefix`) and **Force Path Style** (`force_path_style`, auto-enabled for `minio`/`custom`/IP endpoints) for seamless compatibility with Contabo Object Storage, Cloudflare R2, AWS S3, MinIO, Ceph, and Backblaze B2.
- **Per-Archive Sync Tracking & Retention Coordination (`backend/backupEngine.js`, `backend/scheduler.js`):** Added idempotent `s3_status`, `s3_key`, `s3_synced_at`, and `s3_error` columns, coordinated S3 upload completion prior to retention pruning, and pruned expired remote S3 objects automatically.
- **Two-Way S3 REST API (`backend/backupRouter.js`):** Added `POST /api/backups/:filename/sync-s3`, `GET /api/backups/s3/objects`, `POST /api/backups/s3/pull`, and `DELETE /api/backups/s3/objects` (with `BACKUP_S3_DELETE` audit logging).

### Frontend Backup UX & Enterprise Setup Guide
- **Backup Dashboard & Remote S3 Browser (`frontend/src/components/backups/BackupsView.jsx`):** Replaced static cloud badges with live per-archive S3 status pills (`Synced`, `Uploading`, `Failed` with error tooltip, `Local`), added manual **Upload / Retry S3** icon actions, built a **Remote S3** browser sub-tab (**Pull to Local** & **Delete Remote** via `<ConfirmModal>`), added `/etc/letsencrypt` and `/etc/systemd/system` preset path chips, replaced native `window.confirm()` with `<ConfirmModal>`, and polished Light/Dark modal styling.
- **Interactive Backup & Cloud Setup Guide (`frontend/src/components/backups/BackupSetupGuideModal.jsx`):** Added a responsive 4-tab modal (**Snapshots & Schedules** with copyable cron examples and `BACKUP_ENCRYPTION_KEY` warning, **S3 Object Storage** with dynamic provider selector for R2/Contabo/AWS/MinIO/B2, **Google Drive OAuth2** 5-step walkthrough with copyable Playground URI & scope, and **Restore & Recovery** 3-2-1 guide) wired into both the Backups header and Cloud Sync modal.

## [1.15.6] - 2026-12-03

### Terminal Subsystem — Desktop, Mobile & Security Overhaul
- **Search, PTY Cleanup & Connection Stability (`TerminalView.jsx`, `TerminalActionBar.jsx`):** Fixed broken in-terminal search by separating `onToggleSearch` from `onSearch` (wiring `Ctrl+Shift+F` / `Cmd+Shift+F`, Match Case, and `Escape`), terminated orphaned backend `bash` PTYs on tab close (`kill` / `DELETE /api/terminal/sessions/:id`), added a `25s` WebSocket keepalive heartbeat (`ping`/`pong`), exponential backoff auto-reconnect (`1s–8s`, max 5 attempts), and inline `session_closed` notices.
- **Presets Protection & Native Dialog Replacement (`PresetsDropdown.jsx`, `terminalPresets.js`, `terminalRouter.js`):** Fixed `is_default` vs `is_builtin` detection so built-in presets are badged and protected from deletion (with backend HTTP `403` enforcement), and replaced native `window.confirm()` / `window.alert()` with `<ConfirmModal>` and `onShowToast`.
- **Desktop Workspace Polish (`TerminalView.jsx`, `TerminalActionBar.jsx`):** Added Full-Screen mode (`Maximize2`/`Minimize2` overlay), persisted Font Size controls (`11px–20px`, `nexus_terminal_font_size`), inline double-click tab renaming with monotonic `bash #N` numbering, Copy/Paste buttons + `Ctrl+Shift+C`/`V` shortcuts, and `h-full flex-1 min-h-0` container fit.
- **Mobile & Tablet Native-Grade UX (`App.jsx`, `TerminalView.jsx`, `TerminalActionBar.jsx`, `VirtualTouchBar.jsx`):** Added `window.visualViewport` soft-keyboard-aware resizing with `60ms` debounced `fitAddon.fit()` + `resize`, `.xterm-helper-textarea` mobile input hygiene (`autocorrect="off"`, `autocapitalize="none"`, `spellcheck="false"`, `enterkeyhint="send"`), responsive `11px` mobile default font size, compact `< md` toolbar with `MoreVertical` overflow menu and `36px` touch targets, focus-safe `VirtualTouchBar` with ref-backed sticky one-shot `CTRL`/`ALT` modifiers (IME-safe) and one-tap `nano` keys (`^X`, `^O`, `^W`, `^K`, `^U`), and a floating **↓ Bottom** scroll pill.
- **Transport & PTY Lifecycle Hardening (`terminalWs.js`, `terminalSessions.js`, `terminalRouter.js`, `server.js`):** Moved JWT auth to `Sec-WebSocket-Protocol` (`['nexus-terminal', token]`) eliminating `?token=` query string leakage, enforced `MAX_TERMINAL_SESSIONS` (default `10`, HTTP `429` / WS `4029`), added `TERMINAL_SESSION_CLOSE` and `TERMINAL_SESSION_KILL` audit events, and wired `destroyAllSessions()` on `SIGTERM`/`SIGINT`.

### SSL & Let's Encrypt Engine — Shared Nginx Config Viewer & Editor
- **Managed & Brownfield Config Resolution (`backend/vhostEngine.js`, `backend/sslRouter.js`, `backend/vhostRouter.js`):** Added `findNginxConfigForDomain`, `readNginxConfigForDomain`, and `saveNginxConfigForDomain` resolving both NexusControl-managed (`nexus_vhost_<domain>.conf`) and external/brownfield configs across `NGINX_CONF_DIR` and `/etc/nginx/sites-enabled` with strict path-boundary/symlink guards (`GET`/`PUT /api/ssl/nginx-config/:domain` and `/api/vhosts/:domain/config`).
- **Atomic Validation, Rollback & Audit Logging:** Every save creates a pre-change `.bak` backup outside Nginx include directories, runs `nginx -t`, automatically rolls back on syntax failure returning the exact `nginxStderr` without reloading, reloads Nginx on pass, and logs `NGINX_CONFIG_EDIT` to the SHA-256 audit ledger.
- **Shared Editable Monaco Modal (`VHostConfigModal.jsx`, `SslView.jsx`, `VHostView.jsx`):** Upgraded `VHostConfigModal.jsx` into an editable Monaco Config Editor (`Ctrl+S`, Dark/Light synced, `Managed` vs `External / Brownfield` badges, Copy, Reset, inline rollback error banner, graceful 404 empty state) and added an **Nginx** config action button next to every domain in **SSL & Let's Encrypt Engine** and **Domains & Proxy**.

## [1.15.5] - 2026-12-03

### Overview & Telemetry
- **Live Process Manager Redesign (`frontend/src/components/ProcessManager.jsx`):** Refactored the header and toolbar into a 2-tier layout with a live process count badge, fluid search bar with clear (`X`) button, CPU%/RAM% sort toggle, and a constrained `max-h-[420px]` scrollable table with sticky headers.
- **Service Supervisor Symmetry (`frontend/src/components/ServiceSupervisor.jsx`):** Aligned `ServiceSupervisor.jsx` with `ProcessManager.jsx` (`nx-card p-5 flex flex-col`, matching 2-tier header + search/status filter bar, and constrained `max-h-[420px]` scrollable body) so Overview cards stay visually balanced side by side.
- **Top Navigation Live Telemetry Fix (`frontend/src/components/nav/TopHeader.jsx`, `frontend/src/components/nav/MobileNav.jsx`):** Fixed `CPU%` and `RAM%` telemetry bindings to read live `telemetry.cpu.usage` and `telemetry.memory.usedPct` instead of displaying `0%`.

### File Manager Productivity & UX
- **Keyboard Shortcuts Overhaul & Updated Guide (`FileManager.jsx`, `KeyboardShortcutsModal.jsx`):** Fixed `Enter` to open selected files/folders (including when focus is on row checkboxes) and added a full shortcut suite (`N`, `Shift+N`, `P`/`Alt+D`, `/`/`Ctrl+F`, `Alt+R` even while search is focused, `Alt+ArrowLeft/Right/Up`, `Backspace`, `V`, `.`/`H`, `F`, `?`, `Escape`) with a grouped Keyboard Shortcuts Guide modal.
- **Multi-Select Bulk Actions Menu (`FileTopBar.jsx`, `CopyToModal.jsx`, `ChmodModal.jsx`, `backend/filesRouter.js`):** Replaced the standalone "Copy To" button with a toggleable **Actions (N)** bulk operations dropdown supporting **Copy to...**, **Move to...**, **Compress (.tar.gz / .zip)**, **Download** (single file or streamed bundle via `POST /api/files/download-batch`), **Permissions (chmod)** (single & batch `paths`), and destructive **Delete Selected** guarded by `ConfirmModal`.
- **Full-Screen File Manager Mode (`FileTopBar.jsx`, `FileManager.jsx`):** Added a toolbar Full-Screen toggle (`Maximize2` / `Minimize2`) and `F` / `Escape` keyboard control expanding the File Manager to a `fixed inset-0 z-40` viewport overlay while keeping all modals and menus above at `z-50`.
- **Item Details Modal & On-Demand Directory Size (`FileDetailsModal.jsx`, `backend/files.js`, `backend/filesRouter.js`):** Added right-click **Details** backed by `GET /api/files/stat` (Name, Full Path with one-click Copy, Type/MIME, Symlink target, Size, symbolic & octal Permissions, Owner/Group UID/GID, Modified/Accessed/Created timestamps) and on-demand directory size calculation via `GET /api/files/folder-size` (`du -sb` via `execFile`, 15s timeout returning `408`, and `SIGTERM` abort on modal close / disconnect).
- **Custom Quick Access Pins (`FileContextMenu.jsx`, `FileSidebar.jsx`):** Added directory-only **Add to Quick Access** / **Remove from Quick Access** persisted in `localStorage` (`nx_fm_quick_access`, capped at 8 custom folders with `X/8` counter and hover-visible unpin controls).
- **Drag-and-Drop File Upload Overlay & Live Progress Tray (`FileManager.jsx`):** Added a flicker-free `dragCounter` drop overlay (`Drop files to upload` + active target directory) working in both standard and Full-Screen modes, directory drop guard toast, and chunked `XMLHttpRequest` uploads (`xhr.upload.onprogress`) with a dismissible bottom-right **Upload Progress Tray** and per-file cancel controls.

## [v1.15.4] - 2026-12-02

### Fixed
- **Dynamic Public IPv4 Detection (`backend/vhostEngine.js`):** Removed the hardcoded `'132.145.70.205'` fallback IP and implemented async cached `getServerPublicIpv4()` (respects `SERVER_PUBLIC_IP`, 15-minute TTL cache, IPv4-forced `https.get({ family: 4, timeout: 3000 })` against `api.ipify.org` / `ifconfig.me/ip`, and `os.networkInterfaces()` external IPv4 fallback). Updated `verifyDnsRecord` and SSL pre-flight checks to use dynamic IPv4 resolution.
- **Brownfield Nginx IP-Specific `listen` Compatibility (`backend/vhostEngine.js`):** Added `detectIpSpecificNginxListen(publicIp)` scanning active `.conf` files for explicit `listen <publicIp>:80` / `:443` binds. On brownfield servers, `createOrUpdateVHost`, `enableSsl`, and `disableSsl` emit `listen <publicIp>:80;` and `listen <publicIp>:443 ssl;` alongside wildcard binds, while leaving clean servers unchanged.
- **Dynamic MariaDB/MySQL Port & `skip-networking` Pre-Flight (`backend/appHubEngine.js`, `backend/mysqlEngine.js`):** Added `detectMysqlRuntimeConfig()` checking `MYSQL_PORT` and querying `mariadb`/`mysql` for `port` and `skip_networking`. Rejects `skip_networking=ON` immediately with a clear diagnostic error instead of raw `ECONNREFUSED`, and propagates custom ports consistently across firewall rules, TCP readiness probes, host pool connections, and container environment variables.

## [v1.15.3] - 2026-12-01

### Added & Fixed
- **Docker-to-Host Database Bridge Provisioner (`backend/appHubEngine.js`):** Added `ensureDockerHostDbConnectivity(dbType)` before starting DB-backed apps (`mysql`/`mariadb` 3306, `postgres` 5432). Dynamically resolves the Docker bridge gateway IP, ensures OS-agnostic firewall rules (`ufw allow in on docker0` on Ubuntu/Debian or `firewalld` rich rules on AlmaLinux/RHEL without opening DB ports publicly), writes an isolated MariaDB drop-in (`99-nexuscontrol-docker.cnf`) when bound exclusively to `127.0.0.1` behind an active firewall, and verifies live TCP reachability via Node's native `net.createConnection` before container launch.
- **Post-Deploy Container Readiness Monitor & Zombie Cleanup (`backend/appHubEngine.js`, `backend/db.js`, `backend/appHubRouter.js`):** New deployments start in `booting` status and run a background `monitorAppReadiness` loop (3s interval, 120s max) inspecting `docker inspect` state and probing `http://127.0.0.1:<port>/` via native `http.get`, transitioning to `running` on HTTP `< 500` or `unhealthy` with captured container logs (`health_detail` / `last_error`). Registered `docker rm -f <containerName>` rollback prior to `docker run` so failed or `Created` zombie containers are always purged.
- **Container Logs API (`GET /api/apps/:id/logs?tail=50`):** Added RBAC-protected log inspection endpoint mounted on both `/api/apps` and `/api/apphub`.
- **App-Grade Nginx Proxy Profiles (`backend/vhostEngine.js`):** Upgraded Web Apps Hub reverse proxy templates with `proxy_connect_timeout 60s;`, `proxy_send_timeout 300s;`, `proxy_read_timeout 300s;`, `proxy_request_buffering off;`, WebSocket headers, and `client_max_body_size 512M;` (`10G` for Nextcloud), preserved across SSL enable/disable cycles.
- **Frontend Booting UI & Container Log Viewer (`AppHubView.jsx`, `InstalledAppsGrid.jsx`, `AppInstallModal.jsx`, `AppLogsModal.jsx`):** Added silent 3s polling of `/api/apps` while apps are `booting`, pulsing **"Initializing..."** status badges, disabled **"Open Application"** buttons until HTTP readiness completes, automatic warning banners for `unhealthy` apps, and a dark terminal **Logs** modal.

## [v1.15.2] - 2026-12-01

### Fixed
- **Web Apps Hub Catch-22 Deployment Bug (`backend/appHubEngine.js`):** Fixed `installApp` calling `vhostEngine.getVHostConfig(cleanDomain)` without a non-throwing guard, which immediately threw `Virtual host for domain "<domain>" does not exist.` for every brand-new domain (even with `enableSSL: false`) while rejecting domains with manually pre-created vHosts as already existing.
- **Resilient Nginx vHost Lookup (`backend/vhostEngine.js`):** Added non-throwing `findVHostFile(domain)` and `vhostExists(domain)` helpers that check canonical `nexus_vhost_<domain>.conf` / `.conf.disabled` paths and fall back to scanning `NGINX_CONF_DIR` by `# Domain:` header or discrete `server_name` token across `getVHostConfig`, `deleteVHost`, `toggleVHost`, `enableSsl`, and `disableSsl`.
- **Idempotent Rollback & Error Preservation (`backend/appHubEngine.js`):** Isolated rollback cleanup steps (container, DB/user, data dir, vHost, SQLite record) with individual `try/catch` guards that ignore missing-resource errors so failed deployments always surface the original root error without masking it.
- **Regression Tests (`backend/tests/appHub.test.js`):** Added 5 Jest regression tests covering `enableSSL: false`, `enableSSL: true` execution ordering, rollback safety when Docker fails prior to vHost creation, existing vHost collision rejection, and resilient `server_name` lookup.

## [v1.15.1] - 2026-12-01

### Fixed
- **Mobile File Manager Navigation (`FileTopBar.jsx`):** Refactored the File Manager top bar into a mobile-first two-row responsive layout (`< md`) so the **Path Breadcrumb & Quick Path Bar** renders as a dedicated full-width row directly beneath compact top navigation controls instead of collapsing to zero width on mobile viewports, while preserving the unified inline layout on desktop (`md:flex-1`).
- **Auto-Scrolling Swipeable Breadcrumbs:** Added `.no-scrollbar` CSS utilities (`index.css`) and a `useEffect` + `breadcrumbScrollRef` auto-scroller (`scrollLeft = scrollWidth`) so long paths stay on one horizontally swipeable line and automatically scroll to the rightmost active directory on navigation.
- **Tap-to-Edit Quick Path Access & Mobile Autocomplete (`FileTopBar.jsx`, `PathAutocomplete.jsx`):** Added a visible `Edit3` quick-jump button on the right edge of the breadcrumb bar, a full-width Quick Path form with a dedicated **"Go"** submit button (`enterKeyHint="go"`), and viewport-safe autocomplete dropdown sizing (`w-full max-h-60 overflow-y-auto`) so suggestions never clip on narrow phone screens.

## [v1.15.0] - 2026-12-01

### Added
- **File Manager Search API (`GET /api/files/search`):** Fixed broken search endpoint with native `fs.promises.readdir` filename matching, case-insensitivity, recursive traversal, 200 items result cap, and a 5-second scan timeout guard to protect the Node.js event loop.
- **Content Grep Search:** Added text file content search (`content=true`) returning matching line numbers and contextual snippets (skipping binary files and files > 2MB to protect the ~35MB RAM footprint).
- **Move Conflict Check API (`POST /api/files/move/check`):** Pre-flight validation flagging self-drops, moving folders into their own descendants, and colliding destination filenames.
- **Enhanced Move API (`POST /api/files/move`):** Added support for batch source arrays, destination targets, conflict strategies (`overwrite`, `skip`, `rename`), and cryptographic audit logging (`FILE_MOVE`).
- **Drag & Drop Moving:** Implemented HTML5 drag & drop in both List and Grid views with multi-selection drag badge counts, clear drop target ring highlights on folders and breadcrumb segments, and drop validation against self-drops.
- **Move Confirmation & Overwrite Modal:** Integrated interactive Move Confirmation modal allowing operators to review moves and select between Overwrite, Skip, and Keep Both (Auto-Rename) for conflicting items.
- **Search Debounce & Cancellation:** Added 300ms debouncing and `AbortController` cancellation to the File Manager search input to prevent network request flooding during rapid typing.
- **Grid View Long Filename UX:** Redesigned Grid View item cards with uniform 2-line clamps (`line-clamp-2 break-words`), non-intrusive 200ms-delayed hover popovers showing full filenames, and in-place expansion upon item selection.
- **Viewport-Aware Context Menu:** Added `useLayoutEffect` dimension measurement and boundary clamping/flipping within 12px viewport margins, alongside a smooth slim scrollbar and `max-h-[calc(100vh-24px)]` overflow protection.

## [v1.14.4] - 2026-11-30

### Fixed
- **Fixed:** Resolved `Uncaught ReferenceError: Cannot access 'Ie' before initialization` blank screen crash in `frontend/src/components/ssl/SslView.jsx` caused by a Temporal Dead Zone (TDZ) circular reference between `useCallback` hook `trackJob` and `fetchData`.
- **Fixed:** Decoupled polling completion handler using a mutable `useRef` reference (`fetchDataRef`), eliminating the uninitialized dependency and guaranteeing stable hook declaration order.
- **Fixed:** Added automatic interval cleanup on component unmount (`activeIntervals.current.forEach(clearInterval)`) to prevent zombie background pollers when navigating away from the SSL view.

## [v1.14.3] - 2026-11-30

### Added
- **Added:** Asynchronous FIFO Job Queue (`enqueueSslJob`) processing one Certbot operation at a time, completely eliminating `504 Gateway Time-out` and Certbot lockfile collisions on long-running certificate operations.
- **Added:** Non-blocking SSL API returning HTTP `202 Accepted` on certificate provisioning, renewal, and revocation, accompanied by live job tracking endpoints (`GET /api/ssl/jobs`, `GET /api/ssl/jobs/:jobId`).
- **Added:** Self-healing renewal engine detecting legacy `webroot` authenticators (`inspectRenewalConfig`) or 403 challenge errors, automatically migrating them to `--nginx` (`selfHealMigrateToNginx`) with zero manual downtime.
- **Added:** Nginx ACME challenge protection (`location ^~ /.well-known/acme-challenge/ { allow all; }`) ensuring challenge files bypass regex dotfile restrictions and IP filter blocks.
- **UI/UX:** Live Active SSL Jobs banner showing queued and running background jobs with real-time polling every 2s, plus a subtle `Legacy Webroot` warning badge for certs awaiting auto-migration.

## [v1.14.2] - 2026-11-30

### Fixed
- **Fixed:** Resolved 504 Gateway Timeout and "Another instance of Certbot is already running" lock collisions by introducing an in-memory Mutex lock (`certbotBusy`) across all Certbot mutations (`provisionCert`, `renewCert`, `renewAll`, `revokeCert`).
- **Fixed:** Added typed HTTP `409 Conflict` response with defensive status indicator and info toast when a concurrent SSL mutation is requested while another is in flight.
- **Fixed:** Added explicit 120-second execution timeout (`timeout: 120000`) to all Certbot subprocess spawns to ensure hung processes receive `SIGTERM` and release system lockfiles, mapped to HTTP `504 Gateway Timeout` with clear diagnostic remediation steps.
- **UI/UX:** Globally disabled Issue, Renew, Force Renew, Revoke, and Renew All buttons while any SSL mutation is running, alongside a pulsing `"Certbot running..."` header status indicator.

## [v1.14.1] - 2026-11-30

### Fixed
- **Fixed:** SSL certificate manual renewal now accurately parses Certbot output for skipped renewals (`not yet due for renewal`) and returns structured `{ renewed, skipped, message }` responses.
- **Fixed:** Prevented unnecessary Nginx reloads when Certbot skips renewal on certificates with >30 days remaining.
- **Added:** Added Force Renew option (`--force-renewal`) with Let's Encrypt rate limit warnings for administrators overriding the 30-day renewal threshold.
- **UI/UX:** Added visible spinning feedback, disabled states, cache-busting requests, and sync timestamps to the SSL dashboard Refresh button.

## [v1.14.0] - 2026-11-30

### Added
- **Added:** SSL & Let's Encrypt Engine (`/api/ssl`) automating 1-click certificate provisioning, renewal monitoring, and revocation across all Nginx virtual hosts.
- **Added:** Certificate management dashboard with live status indicators (Active, Expiring Soon, Expired, Unsecured), expiry countdown, and auto-renewal timer daemon tracking.
- **Added:** Auto-SSL hook in Web Apps Hub 1-Click Installer to automatically request and wire HTTPS certificates upon application launch.
- **Added:** Atomic SSL Nginx template generator in `vhostEngine` supporting HTTP/2, Let's Encrypt ACME challenges, and 301 HTTPS redirection.
- **Security:** Tamper-evident cryptographic audit log integration (`SSL_PROVISION`, `SSL_RENEW`, `SSL_REVOKE`) and strict parameter sandboxing against command injection.

## [v1.13.0] - 2026-10-05

### Added
- **Added:** Web Apps Hub (1-Click Installer) orchestrating Docker, Nginx, and Databases to deploy apps like WordPress and Nextcloud instantly.

## [v1.12.3] - 2026-09-29

### Fixed
- **Fixed:** System Update checker now bypasses GitHub CDN caching for instant update detection and dynamically reads local version state.

## [v1.12.2] - 2026-09-29

### UI/UX
- **UI/UX:** Reorganized sidebar navigation into logical enterprise categories (Applications, Data, System, Security, Maintenance).

## [v1.12.1] - 2026-09-29

### Fixed
- **Fixed:** Global keyboard shortcuts now properly yield to the Monaco Editor and input fields to prevent shortcut hijacking (e.g., Ctrl+C).

## [v1.12.0] - 2026-09-29

### Added
- **Added:** Complete MySQL & MariaDB Management module achieving full feature parity with PostgreSQL (Data Grid, Interactive Schema Builder, Import/Export, and SQL Terminal).

## [v1.11.0] - 2026-09-28

### Added
- **Added:** Firewall & Intrusion Defense module with Fail2ban integration, OS-agnostic port management (Firewalld/UFW), and native offline GeoIP resolution.

## [v1.10.0] - 2026-09-28

### Added
- **Added:** Process & Application Manager PaaS module using native systemd for deployment, zero-downtime restarts, environment variables, and live log streaming.

## [v1.7.2] - 2026-09-28

### Docs
- **Docs:** Added comprehensive TROUBLESHOOTING.md capturing real-world deployment blockers, Nginx 502 fixes, and CI/CD recovery paths.

## [v1.9.0] - 2026-09-28

### Added
- **Added:** Cron Jobs & Scheduled Tasks Manager with visual builder, execution history tracking, and live streaming 'Run Now' terminal.

## [v1.8.0] - 2026-09-28

### Added
- **Added:** Redis & Key-Value Cache Engine with live telemetry, Keyspace Browser, and Interactive Console.

## [v1.7.1] - 2026-09-28

### Enhanced
- **Enhanced:** Upgraded the main File Manager address bar with real-time path autocomplete for directories and files.

## [v1.7.0] - 2026-09-28

### Added
- **Added:** 'Copy To' modal with intelligent directory path autocomplete and integrated conflict resolution.

## [v1.6.2] - 2026-09-28

### Fixed
- **Fixed:** Resolved useMemo crash and updated File Manager to use OS-native Single-Click for selection and Double-Click for opening.

## [v1.6.1] - 2026-09-28

### Fixed
- **Fixed:** File Manager UX updated to support multi-select via Ctrl+Click and Touch Long-Hold.

## [v1.6.0] - 2026-09-27

### Added
- **Added:** Phase 3 of PostgreSQL Engine with Data Import/Export, Table Maintenance (Vacuum/Truncate/Copy), and an Interactive Schema Builder with batch-undo and column reordering.
- **Data Import & Export Engines:** Added `POST /api/postgres/databases/:dbName/tables/:tableName/data/row` for parameterized single-row insertions, `GET .../export/sql` streaming SQL INSERT statements, and `POST .../import` executing transactional CSV/SQL batch imports.
- **Table Maintenance Operations:** Added endpoints for table rename (`PUT /rename`), table duplicate (`POST /duplicate`), safe truncation with identity restart (`POST /truncate`), `VACUUM ANALYZE` (`POST /vacuum`), and table comments (`PUT /comment`).
- **Advanced Schema Mutation Engine:** Added `PATCH /api/postgres/databases/:dbName/tables/:tableName/schema/batch` supporting batch drops, additions, alterations, and physical column reordering via transactional table recreation with sequence and index preservation.
- **Interactive Schema Builder (Config View):** Visual interactive schema editor in `TableDataGrid.jsx` with column inline editing, strike-through delete with instant Undo capability, column UP/DOWN reordering, new column generation, and table maintenance action bar.

## [v1.5.1] - 2026-09-27

### Fixed
- **Frontend CI Build devDependencies:** Explicitly include devDependencies (`npm install --include=dev`) during frontend build in `update.sh` to prevent missing Vite errors in production environments where `NODE_ENV=production` is set.

## [v1.5.0] - 2026-09-27

### Added
- **Added:** Phase 2 of PostgreSQL Engine with deep introspection, Data Grid editing, Global Search, and SQL Terminal.
- **Dynamic Per-Database Connection Pooling:** Implemented `getDbPool(dbName)` in `backend/postgresEngine.js` for instant, cached connection switching across any database catalog without server restarts.
- **Deep Schema & Object Introspection:** Added comprehensive REST endpoints (`/config`, `/privileges`, `/triggers`, `/relations`, `/tables`, `/tables/create`, `/views/create`) querying PostgreSQL system catalogs (`pg_class`, `pg_trigger`, `pg_stat_activity`, `information_schema`).
- **Dynamic Visual Data Grid with Inline CRUD:** Interactive tabular editor (`TableDataGrid.jsx`) with Limit/Offset pagination, primary key-safe inline cell editing, multi-row bulk deletion, schema configuration toggle, and client-side CSV/JSON export.
- **Dedicated Monaco SQL Terminal:** Embedded full-screen Monaco SQL console with keyboard execution (`Ctrl+Enter`), query execution timing, syntax error formatting, and result table / JSON views.
- **Global Cross-Table Database Search:** Deep text scanning across all `varchar` and `text` columns in the database with grouped match cards and instant table navigation.
- **Native Streaming Database Dump (`pg_dump`):** Zero-memory-footprint backup downloads streaming stdout from `pg_dump` directly to client HTTP responses with full, schema-only, and data-only modes.

## [v1.4.0] - 2026-09-27

### Added
- **PostgreSQL Database Management (Phase 1):** Dedicated database supervisor with auto-bootstrapping `SUPERUSER` engine (`backend/postgresEngine.js`), native connection pooling, and credential persistence in `.env`.
- **Database Catalog & Provisioning APIs:** Added `GET /api/postgres/status`, `GET /api/postgres/databases`, `POST /api/postgres/databases`, and `DELETE /api/postgres/databases/:name` endpoints with cryptographic audit logging and SQL injection guards.
- **PostgresManager Dashboard Component:** Interactive management UI featuring cluster metrics (catalogs, disk space, active pool user), database search, quick provisioning modal, strict deletion safeguards, and graceful empty state for uninstalled environments.

## [v1.3.1] - 2026-09-27

### Fixed
- **Systemd Cgroup Isolation for In-App Updates:** Spawns `update.sh` inside an independent transient scope (`systemd-run --scope`) with `nohup` fallback, preventing systemd from aborting the update process during daemon restart.
- **Subshell Environment & PATH Hardening:** Explicitly exports comprehensive binary search paths in `update.sh` and streams output directly to `/opt/NexusControl/update.log`.
- **Live Build Progress Stream:** Added `GET /api/system/update-log` endpoint and integrated live auto-scrolling terminal output in the in-app update modal.

## [v1.3.0] - 2026-09-27

### Added
- **System Optimization Wizard:** Smart heuristic analysis engine scanning for major tools (Apache, Nginx, PHP, MySQL, Redis, Docker, Postfix) and orphaned packages (`apt-get autoremove` / `dnf repoquery`).
- **Interactive Cleaner UI:** Radar scan animation, categorized Smart Cards (Keep, Review, Purge), and selective batch removal controls.
- **Real-Time Deep Purge Streaming:** Server-Sent Events (SSE) live purge runner with terminal streaming output, audit logging, and automated daemon refresh.

## [v1.2.1] - 2026-09-27

### Fixed
- **Strict Pipeline Error Handling:** Enforced strict error handling in update script to prevent silent frontend build failures.

## [v1.2.0] - 2026-09-27

### Added
- **OS Package Manager & Update Scanner:** Cross-platform OS update detection supporting Ubuntu/Debian (`apt-get`) and AlmaLinux/RHEL (`dnf`) with pending package parsing via `GET /api/system/os-packages`.
- **Real-Time Streaming SSE Upgrader:** Live Server-Sent Events execution endpoint (`GET /api/system/os-packages/upgrade`) with interactive glassmorphism terminal modal, color-coded output, and auto-scroll telemetry.
- **Selective & Bulk Package Upgrades:** Intuitive UI table supporting individual package selection, "Select All", and "Upgrade Selected / All" workflows with zero-breakage non-interactive flags.

## [v1.1.0] - 2026-09-27

### Added
- **Detached In-App One-Click Updater:** Native `POST /api/system/update` background process execution with automated frontend reconnection polling and reload.
- **Automated WireGuard Migrations:** State-aware `iptables` dependency check and dynamic default network interface migration in `update.sh`.
- **In-App Version Control UI:** Integrated dashboard update center comparing local tags against upstream GitHub releases with sanitized Markdown changelog parsing.
- **Enhanced Interactive ALLOWED_IPS Security Flow:** Streamlined installation prompt allowing explicit confirmation or opt-out (`0.0.0.0/0`) of client IP restriction.
- **Pre-Update State Backups:** Automatic non-destructive `.tar.gz` archive snapshots created in `/opt/NexusControl_backups/` before applying updates.

## [1.0.1] - 2026-09-25

### Added
- **In-App Version Control & Update Checker:** Native `GET /api/system/updates` endpoint comparing local host versions against upstream GitHub releases.
- **Interactive Changelog Viewer:** Real-time markdown rendering of upstream release notes powered by `marked` and `DOMPurify`.
- **Safe Update Workflow:** Explicit operational guidance and copyable terminal command for executing non-destructive updates via `/opt/NexusControl/update.sh`.
- **Dynamic Public IP & WireGuard Endpoint:** Automatic detection of public host IP via `.env` and fallback resolvers, eliminating hardcoded development addresses.
- **Pre-Update Backup & Guardrails:** Automated tar state snapshots prior to code pulls and installer redirection safeguards for existing installations.

## [1.0.0] - 2026-09-24

### Added
- **Architectural Foundation:** Ultra-lean Node.js v22 backend with native `node:sqlite` in WAL mode, sub-35MB resident RAM footprint, and Vite + React 18 single-page dashboard.
- **Zero-Trust WireGuard VPN:** Native mesh VPN engine (`10.8.0.0/24`), QR code client provisioning, configurable split/full tunnel routing, cloud NAT masquerade, and private panel binding.
- **Fine-Grained Access Control (FGAC):** Multi-role access model (SuperAdmin, Operator, Viewer, Custom) with directory jailing, container isolation, and traversal defense.
- **Cryptographic Audit Ledger:** Tamper-evident SHA-256 hash-chained event journal recording all privileged operations with mathematical verification.
- **Nginx vHost & Let's Encrypt:** Atomic reverse proxy, static site, and redirect staging with automated Certbot SSL provisioning and pre-flight DNS A-record verification.
- **Docker Orchestration:** Zero-dependency UNIX domain socket integration for container lifecycles, real-time stats caching, and port inspection.
- **Disaster Recovery:** High-ratio Zstandard (`zstd`) compression with streaming AES-256-GCM encryption and zero-SDK S3 / Google Drive cloud replication.
- **Webhook & SMTP Alerting:** Asynchronous, non-blocking incident dispatch to Discord, Telegram, and Email (SMTP) with memory-state threshold de-duplication.
- **Enterprise Workspace:** In-browser WebGL Xterm.js root terminal with persistent Node-PTY sessions, 256KB ring buffer replay, virtual touch bar, and Monaco code editor.
- **Automated Lifecycle & Diagnostics:** Unattended `install.sh` with smart Node.js version verification, `update.sh`, `uninstall.sh`, `health.sh`, `logs.sh`, and `diagnose.sh`.
