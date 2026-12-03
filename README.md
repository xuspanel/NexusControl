# NexusControl — Enterprise VPS Control Plane & Operations Engine

[![Version](https://img.shields.io/badge/Version-v1.16.1-0ea5e9?style=flat-square)](CHANGELOG.md)
[![Node.js](https://img.shields.io/badge/Node.js-v22%20LTS-68a063?style=flat-square&logo=node.js)](https://nodejs.org)
[![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)
[![Architecture](https://img.shields.io/badge/Arch-x86__64%20%7C%20aarch64-8957e5?style=flat-square)](https://github.com/xuspanel/NexusControl)
[![Memory Footprint](https://img.shields.io/badge/Memory%20Footprint-~35MB%20RAM-emerald?style=flat-square)](https://github.com/xuspanel/NexusControl)
[![WireGuard](https://img.shields.io/badge/VPN-Zero%20Trust%20WireGuard-88171a?style=flat-square&logo=wireguard)](https://www.wireguard.com/)
[![Tests](https://img.shields.io/badge/Test%20Suites-20%20Passed%20%7C%20289%20Tests-success?style=flat-square)](https://github.com/xuspanel/NexusControl)

**NexusControl** is an ultra-lightweight, zero-bloat, enterprise-grade Linux VPS control plane, monitoring platform, and operations engine. Built directly on native Linux kernel primitives and modern Node.js v22 APIs, NexusControl delivers real-time host telemetry, zero-trust WireGuard mesh VPN management, fine-grained access control (FGAC), Docker socket orchestration, atomic Nginx virtual host management, cryptographic audit logging, streaming disaster recovery, and in-browser root terminals with tmux-style session persistence.

Designed for high-density production environments, single-board computers, and high-performance cloud instances, NexusControl runs entirely as an unprivileged or root systemd daemon with a resident footprint of **~35MB RAM** and **<0.2% CPU utilization**.

---

## Quick Start (One-Line Automated Installation)

Deploy the entire NexusControl panel, dependencies, WireGuard network routing, Docker engine, and Nginx reverse proxy on fresh **Ubuntu**, **Debian**, or **AlmaLinux/RHEL** servers with a single command:

```bash
curl -sSL https://raw.githubusercontent.com/xuspanel/NexusControl/main/install.sh | sudo bash
```

The unattended installer verifies system prerequisites, performs automated OS detection, configures the native NodeSource v22 runtime, scaffold directories, provisions cryptographic secrets (`.env`), compiles the Vite frontend, sets up systemd supervision, and prints your auto-generated administrative credentials.

---

## 1. Architectural Pillars

```
+---------------------------------------------------------------------------------------+
|                                  Client Browser                                       |
|    React 18 + Vite | Tailwind CSS | Xterm.js v6 (WebGL) | Monaco Editor | Lucide     |
+---------------------------------------------------------------------------------------+
                                           |
                 HTTPS / WSS (:443) or Zero-Trust WireGuard Tunnel (:51820 UDP)
                                           v
+---------------------------------------------------------------------------------------+
|                             Nginx Reverse Proxy Layer                                 |
|               (/etc/nginx/conf.d/nexuscontrol.conf / nxpanel.xus.me.conf)             |
|   - Non-buffered SSE streaming (proxy_buffering off)                                  |
|   - Dedicated WebSocket upgrade (Upgrade $http_upgrade; Connection "upgrade";)        |
|   - Real-IP forwarding (X-Real-IP, X-Forwarded-For, X-Forwarded-Proto)                |
+---------------------------------------------------------------------------------------+
                                           |
                              HTTP / WS :8787 (Loopback)
                                           v
+---------------------------------------------------------------------------------------+
|                                NexusControl Daemon                                    |
|              (Bound strictly to 127.0.0.1:8787 or WireGuard 10.8.0.1:8787)            |
|                                                                                       |
|  [Defense-in-Depth Security Perimeter]                                                |
|    * Fine-Grained Access Control (FGAC Jails)  * IP Whitelist Interceptor             |
|    * Three-Step Auth Pipeline (Pass + 2FA + OTP) * Cryptographic Audit Chaining       |
|                                                                                       |
|  [Core Autonomous Subsystems]                                                         |
|    * WireGuard Mesh VPN (10.8.0.0/24)          * Docker Engine (/var/run/docker.sock)|
|    * Atomic Nginx vHost Staging & Port Scanner * Zstd / AES-256-GCM Streaming Backups |
|    * Webhook & SMTP Alerting Worker            * Telemetry Engine (/proc & /sys)      |
|    * Persistent Node-PTY Terminal Supervisor   * Chunked Disk & Trash File Manager    |
|                                                                                       |
|  [Embedded Storage Layer]                                                             |
|    * Node 22 Synchronous SQLite (node:sqlite) in Write-Ahead Logging (WAL) Mode       |
|    * Ring-Buffer Time-Series Metrics | Users & FGAC Policies | Hash-Chained Audit Log |
+---------------------------------------------------------------------------------------+
                                           |
                                           v
+---------------------------------------------------------------------------------------+
|                             Host Linux Kernel & Subsystems                            |
|    sysfs / procfs | systemd (PID 1) | journald | iptables / nftables | WireGuard wg0  |
+---------------------------------------------------------------------------------------+
```

### 1. Ultra-Lean Footprint (~35MB RAM)
NexusControl discards the memory overhead typical of legacy web panels:
- **Native Synchronous SQLite (`node:sqlite`):** Bypasses external database servers using Node 22's built-in `node:sqlite` engine running in Write-Ahead Logging (`WAL`) mode. High-throughput time-series metrics, FGAC user policies, and configuration stores reside in an atomic local file (`metrics.db`) with microsecond query latencies.
- **Native Networking & Stream Buffers (`node:net`, `crypto`):** Port inspection, cryptographic hash chaining, and socket communication execute directly against Node core modules without third-party middleware overhead.
- **Native Fetch Dispatcher:** Event alerting and cloud replication use Node 22's native global `fetch` with `AbortSignal.timeout()`, eliminating redundant HTTP client dependencies.
- **Direct Kernel Telemetry:** Ingests live host statistics directly from `/proc/stat`, `/proc/meminfo`, `/proc/net/dev`, and `/proc/diskstats`, spawning zero external subshells during telemetry gathering loops.

### 2. Zero Heavy Dependencies
- **No Redis:** Session state, ring buffers, and terminal histories are maintained in structured, garbage-collected V8 memory pools.
- **No PostgreSQL / MySQL:** Eliminates multi-hundred-megabyte database runtime requirements.
- **No Heavy ORMs:** Zero Prisma, TypeORM, or Sequelize overhead; all queries utilize raw parameterized prepared statements.
- **No Bloated Cloud SDKs:** S3 and Google Drive replication engines are custom-engineered using pure RFC HTTP/1.1 and streaming REST standards, avoiding hundreds of megabytes of third-party cloud SDK packages.

### 3. Enterprise Minimalist UI
- **Functional, High-Density Interface:** Built with clean, dark-mode administrative typography (`Inter` and `JetBrains Mono`), crisp high-contrast border delineations, and zero performative glassmorphic blur filters.
- **Lightning-Fast Single Page Application:** Compiled using Vite and React 18, ensuring rapid view switching and persistent Server-Sent Events (SSE) connections across tabs without dropped telemetry packets.

---

## 2. Flagship Features

### 🔐 Zero-Trust WireGuard VPN Module
NexusControl features a native, host-level WireGuard mesh VPN engine (`backend/wireguardEngine.js`) that transforms your VPS into a secure bastion host:
- **Automated Host Provisioning:** Instantiates `wg0` on `10.8.0.1/24` listening on UDP port `51820`, complete with public/private server keypairs and automatic IP assignment across `10.8.0.2` – `10.8.0.254`.
- **QR Code Client Provisioning:** Generates RFC-compliant client configurations and terminal/web SVG/PNG QR codes for instant mobile device onboarding (iOS, Android, macOS, Windows, Linux).
- **Split & Full Tunnel Routing:** Configurable client routing allowing full-tunnel gateway redirection (`0.0.0.0/0`) or split-tunnel access (`10.8.0.0/24`).
- **Cloud-Hardened Routing (Oracle OCI / AWS / GCP):** Automatically detects default egress interfaces (`eth0`, `ens3`, `enp0s6`) and applies top-inserted iptables forward rules (`iptables -I FORWARD 1 -i wg0 -j ACCEPT`) and dynamic NAT masquerade, bypassing cloud virtual network restrictions.
- **Private Panel Binding:** Allows binding NexusControl strictly to the internal VPN IP (`10.8.0.1:8787`), taking your management dashboard completely off the public internet.

### 🛡️ Security, Cryptographic Ledger & FGAC
- **SHA-256 Tamper-Evident Audit Ledger:** Every privileged administrative operation is canonically serialized and cryptographically chained to its predecessor (`event_hash = SHA256(prev_hash + ":" + canonicalPayload)`). The integrity verification endpoint mathematically walks the ledger from Genesis to Head to immediately expose any manual row modifications.
- **Fine-Grained Access Control (FGAC) Jailing:** Restrict delegated operators or contractors to isolated directory trees (`allowed_directories`) and specific Docker containers (`allowed_containers`). Directory traversal attacks (`../`, null bytes, symlink breakouts) are actively blocked at the middleware layer with immediate `SECURITY_VIOLATION` event generation.
- **Three-Step Defense-in-Depth Authentication & Graceful Onboarding:**
  1. Master Password Verification (Bcrypt hashing, 10 rounds).
  2. Graceful 2FA Onboarding: Seeded SuperAdmins authenticate seamlessly without lockout; the dashboard prompts with high-visibility banner and one-click in-app QR scanning (`/api/auth/2fa/setup`).
  3. Time-Based One-Time Password (TOTP 2FA via RFC 6238) once activated.
  4. Perimeter IP Verification via 6-digit email OTP (with automatic systemd journal fallback to prevent administrative lockout).

### 🐳 Native Docker & Atomic Nginx Orchestration
- **UNIX Domain Socket Docker Engine:** Communicates directly with `/var/run/docker.sock` over native HTTP without external dependencies. Features container inspection, real-time CPU/memory stats caching, container restarts, log tailing, and safe lifecycle controls.
- **Atomic Nginx Virtual Host Engine:** Stages and validates reverse proxies, static sites, and redirects against `nginx -t` with automatic rollback on syntax failure, preventing web server downtime.
- **Smart Port Inspector & Auto-Allocator:** Scans local TCP sockets using native `node:net` and cross-references existing allocated ports across all managed vHosts, auto-suggesting free ports in the 8080–9999 range.
- **Automated Let's Encrypt SSL Engine:** Pre-flight DNS validation checks domain A-records against the host's public IP before invoking Certbot for zero-failure SSL issuance.

### 🔒 Automated SSL & Let's Encrypt Engine (v1.15.6)
NexusControl features a native Certbot & ACME orchestration engine (`backend/sslEngine.js`) for end-to-end HTTPS certificate lifecycle management:
- **Asynchronous FIFO Job Queue:** Serializes Certbot operations (`queued`, `running`, `completed`, `skipped`, `failed`) via an in-memory queue with HTTP `202 Accepted` non-blocking endpoints, live job tracking, and a 180s hard execution timeout to eliminate lockfile collisions (`Another instance of Certbot is already running`) and 504 Gateway Timeouts.
- **Self-Healing Webroot Migration:** Detects legacy Certbot `authenticator = webroot` renewal configurations and automatically re-provisions using `--nginx`, resolving 403 Forbidden challenge failures during renewals.
- **ACME Challenge Protection:** Virtual host template prioritizes `location ^~ /.well-known/acme-challenge/ { allow all; }` ahead of dotfile deny filters and IP whitelists.
- **1-Click Certificate Issuance & Renewal:** Issues X.509 Let's Encrypt certificates using `--nginx` authenticator with automatic HTTP/2 staging, modern TLSv1.2/TLSv1.3 cipher suites, and atomic 301 HTTPS redirection.
- **Shared Nginx Config Viewer & Editor:** Inspect and edit active Nginx `.conf` files directly from **SSL & Let's Encrypt Engine** or **Domains & Proxy** — resolving both NexusControl-managed and external/brownfield configs (`/etc/nginx/conf.d` and `/etc/nginx/sites-enabled`), with pre-change `.bak` backups, `nginx -t` validation, automatic rollback on syntax errors, and `NGINX_CONFIG_EDIT` audit logging.
- **Certificate Lifecycle Dashboard:** Real-time visibility into all domain certificates with status indicators (`Secured`, `Expiring Soon`, `Expired`, `HTTP Only`), days-remaining countdown bars, live asynchronous queue monitor, and auto-renewal timer daemon tracking (`certbot.timer`).
- **Web Apps Hub Auto-SSL Hook:** Automatically provisions and activates HTTPS certificates for newly deployed applications (WordPress, Nextcloud, Ghost, etc.) during 1-Click deployment.
- **Safe Revocation & HTTP Fallback:** Revokes certificates via ACME and automatically downgrades Nginx virtual hosts back to clean HTTP port 80 to eliminate downtime.

### 📁 Enterprise File Manager & Operations Engine (v1.15.5)
NexusControl provides a complete, desktop-grade web file manager engineered for security, speed, and safety:
- **Fast Filename & Content Search:** High-performance search (`GET /api/files/search`) powered by native `fs.promises.readdir` with case-insensitivity, recursive traversal, 200-result cap, and 5-second scan timeouts. Includes safe content grep searching inside text files (<2MB) with line numbers and snippets, 300ms debounce, and `AbortController` cancellation.
- **Full Keyboard Shortcut Suite & Guide:** Desktop-grade navigation and productivity shortcuts (`Enter` to open, `N` / `Shift+N` to create, `P` / `Alt+D` for quick path jump, `/` / `Ctrl+F` for search, `Alt+R` to toggle Recursive/Grep even while searching, `Alt+←/→/↑` & `Backspace` history/parent navigation, `V` view mode, `.`/`H` hidden files, `F` full-screen, `?` shortcuts guide).
- **Bulk Actions Menu & Full-Screen Mode:** Toggleable **Actions (N)** dropdown for multi-select Copy, Move, Archive (`.tar.gz`/`.zip`), single/bundled Download (`POST /api/files/download-batch`), batch Permissions (`chmod`), and confirmation-guarded Delete, paired with a full-viewport Full-Screen mode (`F` / `Esc`).
- **Drag-and-Drop File Upload Overlay & Move Protection:** Flicker-free external file drag-and-drop upload overlay with live `XMLHttpRequest` progress tray and per-file cancellation, alongside internal multi-item drag-and-drop moving with conflict protection (**Overwrite**, **Skip**, **Keep Both**).
- **Item Details Modal, On-Demand Folder Size & Quick Access Pins:** Right-click **Details** modal (`GET /api/files/stat`) with on-demand `du -sb` directory size calculation (`GET /api/files/folder-size`, 15s timeout & disconnect abort), plus up to 8 custom **Quick Access** pinned folders persisted in `localStorage`.
- **Viewport-Aware Context Menu, Grid UX & Disaster-Safe Trash:** Viewport-clamped context menus, 2-line Grid View filename clamps with hover popovers, and two-stage deletion with Trash inspection and restoration.

### 📊 Overview Telemetry & Live Operations Dashboard (v1.15.5)
- **Live Top-Bar CPU & RAM Gauges:** Real-time SSE-driven `CPU%` and `RAM%` telemetry pills across desktop and mobile navigation bars.
- **Matched Live Process Manager & Service Supervisor:** Symmetrical, fixed-height (`max-h-[420px]`) scrollable Overview cards with sticky table headers, live active count badges, instant search filters, and CPU%/RAM% sorting.

### 💾 Backup & Disaster Recovery Engine (v1.16.0)
- **Streaming Zstandard (`zstd`) & AES-256-GCM Encryption:** Encrypts server paths (with quick presets including `/var/www`, `/etc/nginx`, `/etc/letsencrypt`, `/etc/systemd/system`) and hot-dumped **MySQL/MariaDB** & **PostgreSQL** databases on the fly without intermediate plaintext disk exposure.
- **Hardened Engine & Encrypted Cloud Secrets:** Cloud credentials (`s3_configs.secret_key`, `gdrive_configs.client_secret` & `refresh_token`) are encrypted at rest with `AES-256-GCM` (`enc:v1:...`), DB dumps run shell-free in isolated `0700` per-run directories, overlapping backups are guarded by an in-flight lock (`409 Conflict`), and `validateSafePath()` blocks traversal and protected kernel/auth paths.
- **Zero-SDK Native SigV4 S3 Two-Way Sync:** Pure Node.js 22 AWS Signature Version 4 engine (zero AWS SDK dependencies) supporting **Cloudflare R2**, **Contabo Object Storage**, **AWS S3**, **MinIO**, and **Backblaze B2** with configurable **Key Prefix**, **Force Path Style**, per-archive `s3_status` pills (`Synced`, `Uploading`, `Failed`, `Local`), on-demand **Upload / Retry S3**, coordinated remote retention pruning, and a **Remote S3** sub-tab (**Pull to Local** & **Delete Remote**).
- **Google Drive OAuth2 & Interactive Setup Guide:** Native resumable chunked uploads to Google Drive paired with an in-app 4-tab **Backup & Cloud Setup Guide** covering schedules, `BACKUP_ENCRYPTION_KEY` recovery, provider-specific S3 setup, Google Drive OAuth2 Playground steps, and 3-2-1 disaster recovery.

### 🔔 Webhook & SMTP Alerting Worker
- **Multi-Channel Interceptor:** Dispatches formatted incident cards and threshold alerts to Discord, Telegram, and Email (SMTP via `nodemailer`).
- **Hardware Spikes & Thresholds:** Evaluates CPU and RAM consumption every 5 minutes. Stateful in-memory flags trigger an alert upon initial breach and dispatch an automated recovery alert once usage normalizes, preventing notification spam.
- **Security Interception:** Automatically fires high-priority alerts upon FGAC directory jailbreak attempts, repeated failed logins, or backup replication errors.

### 💻 Enterprise Workspace (Terminal & Editor — v1.15.6)
- **WebGL-Accelerated Multi-Tab Terminal:** Persistent `/bin/bash` pseudo-terminals powered by native `node-pty` with 256KB ring-buffer replay, `25s` keepalive heartbeats, exponential backoff auto-reconnect, Full-Screen mode, persisted Font Size controls (`11px–20px`), inline tab renaming, Copy/Paste (`Ctrl+Shift+C`/`V`), in-terminal search (`Ctrl+Shift+F` + Match Case), protected command presets, and session `.log` export.
- **Native-Grade Mobile & Tablet Terminal UX:** `visualViewport` soft-keyboard-aware resizing, mobile input hygiene (`autocorrect="off"`, `autocapitalize="none"`), compact `< md` toolbar with `MoreVertical` overflow menu, focus-safe `VirtualTouchBar` with IME-safe sticky `CTRL`/`ALT` modifiers and one-tap `nano` keys (`^X`, `^O`, `^W`, `^K`, `^U`), and a floating **↓ Bottom** scroll pill.
- **Hardened WebSocket & PTY Lifecycle:** Authenticates via `Sec-WebSocket-Protocol` (zero JWT query string leakage), enforces `MAX_TERMINAL_SESSIONS`, cleans up PTYs on tab close and `SIGTERM`/`SIGINT` shutdown, and logs `TERMINAL_SESSION_CONNECT` / `CLOSE` / `KILL` to the SHA-256 audit ledger.
- **Monaco Code Editor Overlay:** Full desktop IDE experience with syntax highlighting across 30+ languages, search/replace, bracket matching, and `Ctrl+S` persistence.

### 🐘 PostgreSQL Database Management & Data Studio (Phase 1, 2 & 3)
NexusControl includes a full-fledged, zero-bloat alternative to pgAdmin and PhpMyAdmin for Linux VPS deployments:
- **Zero-Config Superuser Bootstrapping:** Automatically provisions an isolated `nexuscontrol` superuser with cryptographically generated credentials, stored securely in `.env`.
- **Dynamic Per-Database Connection Pooling:** Implements `getDbPool(dbName)` to lazily instantiate and cache connection pools per database catalog without service restarts.
- **Deep Schema Introspection:** Introspects catalogs, row estimates (`pg_stat_user_tables`), active connections (`pg_stat_activity`), foreign key relations, triggers, table privileges, connection limits (`datconnlimit`), and object comments.
- **Visual Data Grid with Inline Editing & Row Insertion:** High-density tabular grid supporting Limit/Offset pagination, column sorting, primary key-safe inline row editing, inline row creation, multi-row bulk deletion, and instant CSV/JSON/SQL exports.
- **Data Import Engine:** Direct CSV and raw SQL text and file ingestion executed within transactional boundaries.
- **Table Maintenance Operations:** Direct operations for table rename (`RENAME TO`), duplication (`CREATE TABLE ... LIKE ... INCLUDING ALL`), safe truncation with identity reset (`TRUNCATE ... RESTART IDENTITY`), optimization (`VACUUM ANALYZE`), and comment descriptions.
- **Interactive Schema Builder with Batch Undo & Column Reordering:** Full visual schema editor supporting column additions, alterations, inline deletion with instant Undo, and column UP/DOWN position reordering executed via transactional table recreations preserving sequences and indexes.
- **Dedicated Monaco SQL Query Console:** Integrated SQL terminal with query execution timing, syntax highlighting, keyboard execution (`Ctrl+Enter`), and result views in both formatted tabular and raw JSON representations.
- **Global Cross-Table Search:** High-speed text scanner across all `varchar` and `text` columns across all tables in a selected database catalog with grouped match cards.
- **Zero-Memory `pg_dump` Streaming:** Directly pipes `pg_dump` standard output into Express HTTP responses with `Content-Disposition: attachment` for Full, Schema-only, and Data-only downloads without buffer exhaustion.

### 🚀 Process & Application Manager (PaaS)
NexusControl turns your Linux VPS into a zero-dependency PaaS deployment engine leveraging native `systemd`:
- **Zero-Dependency Process Supervision:** Generates and isolates native systemd units (`nc-app-[name].service`) for Node.js, Python, Go, and compiled microservices without PM2 or external supervisor overhead.
- **Automated Restarts & Failure Recovery:** Configures `Restart=always` with 5-second backoff and systemd cgroup telemetry tracking.
- **Environment Isolation:** Stores and manages per-app environment variables in `/opt/NexusControl/apps/[name]/.env` with automated service reload on edit.
- **Live Chunked Journalctl Streaming:** Connects to native `journald` and streams real-time console logs directly to the web dashboard via HTTP chunked transfer.

### 🛡️ Firewall & Intrusion Defense (Fail2ban & GeoIP)
- **OS-Agnostic Packet Filtering:** Auto-detects and abstracts host firewalls (`ufw` on Debian/Ubuntu and `firewalld` on AlmaLinux/RHEL). Open and close TCP/UDP ports with zero daemon downtime.
- **Fail2ban Jail Integration:** Interrogates active jails (`fail2ban-client status <jail>`), displaying real-time banned IP lists, block counts, and one-click unban capability.
- **Offline GeoIP Resolution:** Enriches attacker IPs with zero-latency offline city and country flag lookups (`geoip-lite`), visualizing attack origins directly on the dashboard.
- **Manual Threat Mitigation:** Provides one-click instant manual IP banning to immediately isolate suspicious network traffic.

### 🐬 MySQL & MariaDB Management Module
- **Zero-Dependency Superuser Engine:** Native pooled connectivity via `mysql2/promise` with automatic superuser initialization and cached pool management per database.
- **Deep Catalog & Schema Introspection:** Introspects databases, base tables, views, columns, keys (PRI, MUL, UNI), auto-increments, and foreign key relations via `information_schema`.
- **Interactive Data Grid & Inline CRUD:** Paginated data grid with inline cell mutations, multi-row deletion, sorting, filtering, and instant CSV/JSON/SQL exports.
- **Visual Schema Builder with Native Column Reordering:** Full interactive schema builder supporting MySQL's native `FIRST` and `AFTER` column positioning within transactional batch mutations.
- **Native mysqldump Streaming:** Direct chunked streaming of full, schema-only, or data-only dumps directly to browser downloads without temporary disk writes.
- **Monaco SQL Terminal & Global Search:** Interactive Monaco query runner with MySQL syntax highlighting, query benchmarks, and full-database cross-table text search.

### 🌐 Web Apps Hub (1-Click Marketplace Installer — v1.15.3)
NexusControl serves as an autonomous master orchestrator tying together Docker, Nginx, and host databases:
- **Zero-Config App Deployment:** Instantly deploy popular open-source software including **WordPress**, **Ghost**, **Uptime Kuma**, **Nextcloud**, **n8n**, and **Vaultwarden** with a single click.
- **Docker-to-Host DB Bridge Provisioner (UFW & firewalld):** Dynamically resolves the Docker bridge gateway IP, ensures OS-agnostic `docker0` firewall rules across Ubuntu (UFW) and AlmaLinux/RHEL (firewalld) without exposing DB ports publicly, auto-configures MariaDB bridge binding behind active firewalls, and verifies live TCP readiness before launching containers.
- **Post-Deploy Readiness Monitor & Live Log Viewer:** Tracks container startup (`booting` → `running` / `unhealthy`) via native HTTP readiness probes to prevent premature `502 Bad Gateway` clicks, purges failed/zombie containers on rollback, and provides an in-app dark terminal container log viewer (`GET /api/apps/:id/logs`).
- **App-Grade Nginx Proxy Profiles:** Generates reverse proxy virtual hosts with 300s read/send timeouts, disabled request buffering (`proxy_request_buffering off;`), WebSocket support, and `512M` (`10G` for Nextcloud) upload limits preserved across SSL toggles.
- **Integrated Runtime Telemetry & Lifecycle Management:** Tracks live container uptime, CPU %, and memory usage directly on the dashboard with strict teardown gates that safely clean up containers, vHosts, and databases upon uninstallation.

---

## 3. Deployment & Lifecycle Scripts

NexusControl includes a robust suite of shell utilities located in `/opt/NexusControl/`:

| Utility Script | Path | Description |
| :--- | :--- | :--- |
| **`install.sh`** | `/opt/NexusControl/install.sh` | Automated multi-distro installer supporting Ubuntu, Debian, and AlmaLinux/RHEL with directory conflict resolution, interactive domain/SMTP/credentials setup, SSH IP perimeter whitelisting, and automated Let's Encrypt SSL provisioning. |
| **`update.sh`** | `/opt/NexusControl/update.sh` | Pulls upstream code from `main`, updates dependencies, rebuilds frontend assets, and restarts the daemon while preserving all `.env` secrets, databases, and user configs. |
| **`uninstall.sh`** | `/opt/NexusControl/uninstall.sh` | Safely halts services, removes Nginx virtual hosts, and interactively prompts whether to purge all data or preserve databases and backups for reinstallation. |
| **`diagnose.sh`** | `/opt/NexusControl/diagnose.sh` | Level-1 troubleshooting wizard inspecting memory footprint, port bindings (`:8787`, `:51820`), SQLite integrity (`PRAGMA integrity_check`), and IPv4 forwarding. |
| **`logs.sh`** | `/opt/NexusControl/logs.sh` | Real-time log multiplexer concurrently streaming the systemd daemon journal, Nginx error logs, and the cryptographic audit ledger. |
| **`health.sh`** | `/opt/NexusControl/health.sh` | POSIX-compliant health checker validating systemd status, Nginx status, and HTTP `/health` probes. Exits with code `0` (healthy) or `1` (unhealthy) for crontabs or external monitoring agents (Uptime Kuma, Zabbix). |

### Smart Directory Conflict & Runtime Verification (`install.sh`)
When running `install.sh` on an existing server, the installer prevents breaking co-located applications and data:
1. **Directory Conflict Resolution:** Detects existing `/opt/NexusControl` installations and prompts to safely upgrade via `update.sh` or wipe non-Nexus directories.
2. **Interactive Configuration:** Prompts for domain/subdomain, admin credentials, and SMTP settings, while auto-detecting and whitelisting the administrator's SSH client IP.
3. **Smart Node.js Version Check:**
   - **Compatible Runtime (Node >= 22):** Skips NodeSource repository installation and uses the existing engine.
   - **Outdated Runtime (Node < 22):** Warns the user of incompatibility and pauses for interactive confirmation (`[y/N]`) before applying an upgrade.
   - **Fresh Host (No Node):** Automatically configures NodeSource v22 LTS non-interactively.
4. **Nginx vHost & Automated SSL:** Generates custom virtual hosts for the specified domain and automates Let's Encrypt SSL certificate provisioning via Certbot.

---

## 4. Directory Structure

```
/opt/NexusControl/
├── install.sh                    # Automated universal host deployment engine
├── update.sh                     # Zero-downtime codebase updater
├── uninstall.sh                  # Interactive daemon & data uninstaller
├── diagnose.sh                   # System diagnostic wizard & port inspector
├── logs.sh                       # Multi-source real-time log aggregator
├── health.sh                     # Cron-friendly UNIX health checker
├── package.json                  # Root workspace package manifest
├── README.md                     # Official Production Documentation
├── backend/                      # Core Node.js v22 Daemon
│   ├── server.js                 # HTTP & WebSocket entrypoint (:8787)
│   ├── db.js                     # Native SQLite engine & schema migrations
│   ├── auth.js                   # 3-step authentication & session verification
│   ├── security.js               # FGAC jailing, port inspector & UFW auditor
│   ├── wireguardEngine.js        # Native WireGuard VPN configuration engine
│   ├── wireguardRouter.js        # REST API for WireGuard peer management
│   ├── dockerEngine.js           # Native UNIX domain socket Docker client
│   ├── dockerRouter.js           # REST API for container orchestration
│   ├── appHubEngine.js           # 1-Click App Hub orchestrator & catalog
│   ├── appHubRouter.js           # REST API for 1-Click app installation
│   ├── vhostEngine.js            # Atomic Nginx vHost & Certbot manager
│   ├── vhostRouter.js            # REST API for domain and SSL routing
│   ├── backupEngine.js           # Zstandard streaming backup engine
│   ├── backupRouter.js           # REST API for local & cloud backup management
│   ├── s3Engine.js               # Zero-SDK AWS Signature v4 S3 replicator
│   ├── gdriveEngine.js           # Native OAuth2 resumable Google Drive replicator
│   ├── alertEngine.js            # Webhook (Discord/Telegram) & Email (SMTP) worker
│   ├── alertRouter.js            # REST API for alert thresholds & credentials
│   ├── auditLogger.js            # SHA-256 tamper-evident cryptographic ledger
│   ├── auditRouter.js            # REST API for audit verification and search
│   ├── terminalSessions.js       # Persistent node-pty shell supervisor
│   ├── terminalWs.js             # Hardened WebSocket transport layer
│   ├── files.js                  # Native filesystem operations engine
│   ├── filesRouter.js            # REST API for files, uploads, and archives
│   ├── collector.js              # Native /proc and /sys telemetry collector
│   ├── scheduler.js              # Cron worker for backups & resource monitoring
│   ├── metrics.db                # High-speed SQLite database (WAL Mode)
│   ├── nexus_audit.log           # Cryptographic audit ledger
│   └── tests/                    # Integration Test Suite (14 suites, 157 tests)
└── frontend/                     # React 18 + Vite SPA Dashboard
    ├── vite.config.js            # Vite build configuration
    ├── tailwind.config.js        # Tailwind CSS styling definitions
    ├── src/                      # Single Page Application source code
    │   ├── App.jsx               # Main application container & view router
    │   ├── components/           # UI modules (Telemetry, Files, Terminal, Docker, VPN, Alerts)
    │   └── hooks/                # Custom hooks (SSE streaming, Auth state)
    └── dist/                     # Optimized static distribution served by backend
```

---

## 5. Security & Access Model

NexusControl implements strict Role-Based Access Control (RBAC) enforced across all REST and WebSocket routes:

| Role | Telemetry | Files | Terminal | Docker | vHosts | Backups | VPN | Alerts | Audit Log |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **SuperAdmin** | Full | Full Root | Full Root | Full | Full | Full | Full | Full | Full |
| **Operator** | Read | Restricted | Disabled | Actions | Read | Create | Peers | Test | Read |
| **Viewer** | Read | Disabled | Disabled | Read | Read | Disabled| Disabled | Disabled | Disabled |
| **Custom (FGAC)** | Policy | Jailed Dir | Policy | Jailed Containers | Disabled | Disabled | Policy | Disabled | Disabled |

---

## 6. Service Management & Operations

```bash
# Check service status and memory footprint
systemctl status nexuscontrol

# Tail live application logs
journalctl -u nexuscontrol -f

# Run comprehensive system diagnostics
/opt/NexusControl/diagnose.sh

# Run health check (exit code 0 on success)
/opt/NexusControl/health.sh

# Update NexusControl to the latest upstream release
/opt/NexusControl/update.sh
```

---

## ⛑️ Troubleshooting & Known Issues
Encountering a 502 Bad Gateway or an update timeout? We have documented all real-world deployment blockers and their exact terminal fixes.
👉 [**Read the Troubleshooting Guide**](./TROUBLESHOOTING.md)

---

## 7. License

NexusControl is open-source software licensed under the [MIT License](LICENSE).
