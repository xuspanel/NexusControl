const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const http = require('node:http');
const childProcess = require('node:child_process');

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    childProcess.execFile(cmd, args, opts, (err, stdout, stderr) => {
      if (err) {
        if (stdout !== undefined && err.stdout === undefined) err.stdout = stdout;
        if (stderr !== undefined && err.stderr === undefined) err.stderr = stderr;
        return reject(err);
      }
      resolve({ stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

const dbModule = require('./db');
const dockerEngine = require('./dockerEngine');
const vhostEngine = require('./vhostEngine');
const portInspector = require('./portInspector');
const mysqlEngine = require('./mysqlEngine');
const postgresEngine = require('./postgresEngine');
const sslEngine = require('./sslEngine');
const osAdapter = require('./osAdapter');

const APPDATA_BASE_DIR = process.env.APPHUB_DATA_DIR || '/opt/NexusControl/appdata';
const activeMonitors = new Map();

/**
 * High-definition SVG icons for each catalog application
 */
const ICONS = {
  wordpress: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="w-8 h-8 text-sky-500"><circle cx="12" cy="12" r="10"/><path d="m3.6 15 4.8-13.6h2.8l4.8 13.6"/><path d="M5.5 10.5h8"/><path d="M12 2a10 10 0 0 0-7.5 16.5L12 2z"/></svg>`,
  ghost: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="w-8 h-8 text-amber-500"><path d="M9 10h.01"/><path d="M15 10h.01"/><path d="M12 2a8 8 0 0 0-8 8v12l3-3 2.5 2.5L12 19l2.5 2.5L17 19l3 3V10a8 8 0 0 0-8-8z"/></svg>`,
  'uptime-kuma': `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="w-8 h-8 text-emerald-500"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>`,
  nextcloud: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="w-8 h-8 text-blue-500"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>`,
  n8n: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="w-8 h-8 text-rose-500"><circle cx="6" cy="6" r="3"/><circle cx="18" cy="18" r="3"/><circle cx="18" cy="6" r="3"/><line x1="8.5" y1="7.5" x2="15.5" y2="16.5"/><line x1="9" y1="6" x2="15" y2="6"/></svg>`,
  vaultwarden: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="w-8 h-8 text-teal-500"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/><circle cx="12" cy="16" r="1.5"/></svg>`
};

/**
 * 1. The App Catalog Definitions
 */
const APP_CATALOG = [
  {
    id: 'wordpress',
    name: 'WordPress',
    description: "World's leading CMS and publishing platform powering over 40% of the web.",
    iconSvg: ICONS.wordpress,
    category: 'CMS',
    requiredDb: 'mysql',
    image: 'wordpress:latest',
    defaultPort: 80,
    internalPort: 80,
    volumes: [
      { hostSubdir: 'html', containerPath: '/var/www/html' }
    ],
    envBuilder: ({ dbHost, dbName, dbUser, dbPass }) => ({
      WORDPRESS_DB_HOST: dbHost,
      WORDPRESS_DB_NAME: dbName,
      WORDPRESS_DB_USER: dbUser,
      WORDPRESS_DB_PASSWORD: dbPass,
      WORDPRESS_TABLE_PREFIX: 'wp_'
    })
  },
  {
    id: 'ghost',
    name: 'Ghost',
    description: 'Modern, blazing-fast headless CMS and independent newsletter & publishing platform.',
    iconSvg: ICONS.ghost,
    category: 'Publishing',
    requiredDb: 'mysql',
    image: 'ghost:latest',
    defaultPort: 2368,
    internalPort: 2368,
    volumes: [
      { hostSubdir: 'content', containerPath: '/var/lib/ghost/content' }
    ],
    envBuilder: ({ dbHost, dbName, dbUser, dbPass, domain }) => {
      const hostOnly = dbHost.split(':')[0];
      const portOnly = dbHost.split(':')[1] || '3306';
      return {
        url: `http://${domain}`,
        NODE_ENV: 'production',
        database__client: 'mysql',
        database__connection__host: hostOnly,
        database__connection__port: portOnly,
        database__connection__user: dbUser,
        database__connection__password: dbPass,
        database__connection__database: dbName
      };
    }
  },
  {
    id: 'uptime-kuma',
    name: 'Uptime Kuma',
    description: 'Self-hosted monitoring tool with real-time status pages, TLS checks and multi-channel alerts.',
    iconSvg: ICONS['uptime-kuma'],
    category: 'Monitoring',
    requiredDb: 'none',
    image: 'louislam/uptime-kuma:1',
    defaultPort: 3001,
    internalPort: 3001,
    volumes: [
      { hostSubdir: 'data', containerPath: '/app/data' }
    ],
    envBuilder: () => ({})
  },
  {
    id: 'nextcloud',
    name: 'Nextcloud',
    description: 'Self-hosted private cloud suite: file sync & share, groupware, calendar, and office suite.',
    iconSvg: ICONS.nextcloud,
    category: 'Productivity',
    requiredDb: 'mysql',
    image: 'nextcloud:latest',
    defaultPort: 80,
    internalPort: 80,
    volumes: [
      { hostSubdir: 'html', containerPath: '/var/www/html' }
    ],
    envBuilder: ({ dbHost, dbName, dbUser, dbPass, domain, adminEmail, adminPassword }) => ({
      MYSQL_HOST: dbHost,
      MYSQL_DATABASE: dbName,
      MYSQL_USER: dbUser,
      MYSQL_PASSWORD: dbPass,
      NEXTCLOUD_ADMIN_USER: (adminEmail ? adminEmail.split('@')[0] : 'admin').replace(/[^a-zA-Z0-9_]/g, '') || 'admin',
      NEXTCLOUD_ADMIN_PASSWORD: adminPassword || dbPass,
      NEXTCLOUD_TRUSTED_DOMAINS: domain
    })
  },
  {
    id: 'n8n',
    name: 'n8n Automation',
    description: 'Self-hosted workflow automation platform with multi-step logic and 350+ native app nodes.',
    iconSvg: ICONS.n8n,
    category: 'Automation',
    requiredDb: 'none',
    image: 'n8nio/n8n:latest',
    defaultPort: 5678,
    internalPort: 5678,
    volumes: [
      { hostSubdir: 'data', containerPath: '/home/node/.n8n' }
    ],
    envBuilder: ({ domain }) => ({
      N8N_HOST: domain,
      N8N_PORT: '5678',
      N8N_PROTOCOL: 'http',
      WEBHOOK_URL: `http://${domain}/`
    })
  },
  {
    id: 'vaultwarden',
    name: 'Vaultwarden',
    description: 'Ultra-lightweight Bitwarden-compatible password manager written in Rust.',
    iconSvg: ICONS.vaultwarden,
    category: 'Security',
    requiredDb: 'none',
    image: 'vaultwarden/server:latest',
    defaultPort: 80,
    internalPort: 80,
    volumes: [
      { hostSubdir: 'data', containerPath: '/data' }
    ],
    envBuilder: ({ domain }) => ({
      DOMAIN: `http://${domain}`,
      SIGNUPS_ALLOWED: 'true'
    })
  }
];

/**
 * Returns the entire marketplace catalog
 */
function getCatalog() {
  return APP_CATALOG.map(app => ({
    id: app.id,
    name: app.name,
    description: app.description,
    iconSvg: app.iconSvg,
    category: app.category,
    requiredDb: app.requiredDb,
    image: app.image,
    defaultPort: app.defaultPort
  }));
}

/**
 * Returns a specific app definition from the catalog
 */
function getCatalogApp(appId) {
  return APP_CATALOG.find(a => a.id === appId) || null;
}

/**
 * Query SQLite for installed apps
 */
function getInstalledAppsFromDb() {
  try {
    const stmt = dbModule.db.prepare(`
      SELECT * FROM installed_apps ORDER BY created_at DESC
    `);
    return stmt.all() || [];
  } catch (err) {
    console.error('[AppHub] Error querying installed_apps:', err.message);
    return [];
  }
}

/**
 * Query single installed app by ID or domain
 */
function getInstalledAppByIdOrDomain(idOrDomain) {
  try {
    const stmt = dbModule.db.prepare(`
      SELECT * FROM installed_apps WHERE id = ? OR domain = ? LIMIT 1
    `);
    return stmt.get(idOrDomain, idOrDomain) || null;
  } catch (err) {
    console.error('[AppHub] Error querying app:', err.message);
    return null;
  }
}

/**
 * List all installed apps merged with live Docker container metrics & state
 */
async function listInstalledApps() {
  const dbApps = getInstalledAppsFromDb();
  let liveContainers = [];
  try {
    liveContainers = await dockerEngine.listContainers(true);
  } catch (_) {}

  const cachedMetrics = dockerEngine.getCachedContainerMetrics()?.containers || [];

  return dbApps.map(app => {
    // Find matching container by name or ID
    const container = liveContainers.find(c => {
      if (app.container_id && (c.Id === app.container_id || c.Id.startsWith(app.container_id))) return true;
      if (app.container_name && Array.isArray(c.Names)) {
        return c.Names.some(n => n.replace(/^\//, '') === app.container_name);
      }
      return false;
    });

    const metrics = cachedMetrics.find(m => {
      if (app.container_id && m.id && m.id.startsWith(app.container_id.slice(0, 12))) return true;
      if (app.container_name && m.name === app.container_name) return true;
      return false;
    });

    const isRunning = container ? container.State === 'running' : false;
    let effectiveStatus;
    if (app.status === 'booting') {
      effectiveStatus = container && (container.State === 'exited' || container.State === 'dead')
        ? 'unhealthy'
        : 'booting';
    } else if (app.status === 'unhealthy') {
      effectiveStatus = 'unhealthy';
    } else {
      effectiveStatus = isRunning ? 'running' : container ? container.State : 'offline';
    }

    return {
      id: app.id,
      appId: app.app_id,
      appName: app.app_name,
      domain: app.domain,
      containerId: app.container_id ? app.container_id.slice(0, 12) : null,
      containerName: app.container_name,
      hostPort: app.host_port,
      internalPort: app.internal_port,
      dbType: app.db_type,
      dbName: app.db_name,
      dbUser: app.db_user,
      adminEmail: app.admin_email,
      status: effectiveStatus,
      healthDetail: app.health_detail || app.last_error || null,
      lastError: app.last_error || null,
      state: container ? container.Status : 'Container not found',
      cpuPercent: metrics ? metrics.cpuPercent : 0,
      memoryUsage: metrics ? metrics.memoryUsage : { used: 0, limit: 0, percent: 0 },
      dataDir: app.data_dir,
      createdAt: app.created_at,
      updatedAt: app.updated_at
    };
  });
}

// =========================================================================
// Docker-to-Host Database Bridge Provisioner (Ubuntu UFW & AlmaLinux firewalld)
// =========================================================================

/**
 * Dynamically resolve Docker default bridge gateway IP and subnet
 */
async function resolveDockerBridgeGateway() {
  let gatewayIp = '172.17.0.1';
  let bridgeSubnet = '172.17.0.0/16';

  try {
    const { stdout } = await execFileAsync(
      'docker',
      ['network', 'inspect', 'bridge', '--format', '{{(index .IPAM.Config 0).Gateway}} {{(index .IPAM.Config 0).Subnet}}'],
      { timeout: 10000 }
    );
    const parts = stdout.trim().split(/\s+/).filter(Boolean);
    if (parts[0] && /^\d{1,3}(\.\d{1,3}){3}$/.test(parts[0])) {
      gatewayIp = parts[0];
    }
    if (parts[1] && /^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(parts[1])) {
      bridgeSubnet = parts[1];
    }
  } catch (_) {
    // Fallback to standard Docker bridge defaults
  }

  return { gatewayIp, bridgeSubnet };
}

/**
 * Ensure OS firewall (UFW or firewalld) permits Docker bridge traffic on the DB port
 * without ever exposing the DB port publicly.
 */
async function ensureFirewallDockerBridgeRule(port, bridgeSubnet) {
  // 1. Check UFW (Ubuntu / Debian)
  try {
    const { stdout: ufwOut } = await execFileAsync('ufw', ['status'], { timeout: 10000 });
    if (/Status:\s*active/i.test(ufwOut)) {
      const lines = ufwOut.split('\n');
      const hasDockerRule = lines.some(
        (line) => line.includes(String(port)) && /docker0/i.test(line) && /ALLOW/i.test(line)
      );
      if (!hasDockerRule) {
        await execFileAsync(
          'ufw',
          ['allow', 'in', 'on', 'docker0', 'to', 'any', 'port', String(port), 'proto', 'tcp'],
          { timeout: 10000 }
        );
      }

      // Verify port is NOT publicly exposed via UFW (no Anywhere allow without docker0)
      const isPubliclyOpen = lines.some(
        (line) =>
          new RegExp(`\\b${port}(/tcp)?\\b`).test(line) &&
          /ALLOW\s+IN?/i.test(line) &&
          /Anywhere/i.test(line) &&
          !/docker0/i.test(line)
      );

      return {
        firewall: 'ufw',
        active: true,
        ruleAdded: !hasDockerRule,
        blocksExternalPort: !isPubliclyOpen
      };
    }
  } catch (_) {
    // UFW not installed or inactive
  }

  // 2. Check firewalld (AlmaLinux / RHEL / CentOS / Rocky)
  try {
    const { stdout: fwState } = await execFileAsync('firewall-cmd', ['--state'], { timeout: 10000 });
    if (/running/i.test(fwState)) {
      let dockerInTrusted = false;
      try {
        const { stdout: trustedIfs } = await execFileAsync('firewall-cmd', ['--zone=trusted', '--list-interfaces'], { timeout: 10000 });
        dockerInTrusted = trustedIfs.trim().split(/\s+/).includes('docker0');
      } catch (_) {}

      let hasRichRule = false;
      try {
        const { stdout: richRules } = await execFileAsync('firewall-cmd', ['--list-rich-rules'], { timeout: 10000 });
        hasRichRule = richRules.includes(bridgeSubnet) && richRules.includes(`port="${port}"`);
      } catch (_) {}

      let ruleAdded = false;
      if (!dockerInTrusted && !hasRichRule) {
        const richRule = `rule family="ipv4" source address="${bridgeSubnet}" port port="${port}" protocol="tcp" accept`;
        await execFileAsync('firewall-cmd', ['--permanent', `--add-rich-rule=${richRule}`], { timeout: 10000 });
        await execFileAsync('firewall-cmd', ['--reload'], { timeout: 10000 });
        ruleAdded = true;
      }

      let isPubliclyOpen = false;
      try {
        const { stdout: pubPorts } = await execFileAsync('firewall-cmd', ['--list-ports'], { timeout: 10000 });
        const { stdout: pubServices } = await execFileAsync('firewall-cmd', ['--list-services'], { timeout: 10000 });
        const portToken = `${port}/tcp`;
        const svcName = port === 3306 ? 'mysql' : port === 5432 ? 'postgresql' : '';
        isPubliclyOpen =
          pubPorts.split(/\s+/).includes(portToken) ||
          (Boolean(svcName) && pubServices.split(/\s+/).includes(svcName));
      } catch (_) {}

      return {
        firewall: 'firewalld',
        active: true,
        ruleAdded,
        blocksExternalPort: !isPubliclyOpen
      };
    }
  } catch (_) {
    // firewalld not installed or inactive
  }

  return {
    firewall: 'none',
    active: false,
    ruleAdded: false,
    blocksExternalPort: false
  };
}

/**
 * Check if DB service is listening on 0.0.0.0:<port>, [::]:<port>, or <gatewayIp>:<port>,
 * vs exclusively loopback (127.0.0.1:<port> / [::1]:<port>).
 */
async function checkDbListeningOnAddress(port, gatewayIp) {
  try {
    const { stdout } = await execFileAsync('ss', ['-tlnH', 'sport', '=', `:${port}`], { timeout: 5000 });
    const lines = stdout.trim().split('\n').filter(Boolean);
    if (lines.length === 0) {
      return { listening: false, reachableOnBridge: false, boundLoopbackOnly: false };
    }

    let listensAllOrGateway = false;
    let listensLoopback = false;

    for (const line of lines) {
      const cols = line.trim().split(/\s+/);
      const localAddr = cols[3] || '';
      if (
        localAddr.startsWith('0.0.0.0:') ||
        localAddr.startsWith('*:') ||
        localAddr.startsWith('[::]:') ||
        localAddr === `:::${port}` ||
        localAddr.startsWith(`${gatewayIp}:`)
      ) {
        listensAllOrGateway = true;
      } else if (localAddr.startsWith('127.0.0.1:') || localAddr.startsWith('[::1]:')) {
        listensLoopback = true;
      }
    }

    return {
      listening: true,
      reachableOnBridge: listensAllOrGateway,
      boundLoopbackOnly: listensLoopback && !listensAllOrGateway
    };
  } catch (_) {
    return { listening: null, reachableOnBridge: null, boundLoopbackOnly: false };
  }
}

/**
 * Live TCP readiness probe using Node native net.createConnection
 */
function probeTcpPort(host, port, timeoutMs = 3000) {
  return new Promise((resolve) => {
    let settled = false;
    const socket = net.createConnection({ host, port, timeout: timeoutMs });

    const done = (ok) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch (_) {}
      resolve(ok);
    };

    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

/**
 * Detect active MariaDB/MySQL TCP port and whether skip-networking is enabled.
 * Checks process.env.MYSQL_PORT and queries `mariadb` (fallback `mysql`) for
 * `port` and `skip_networking` variables (falling back to port 3306).
 */
async function detectMysqlRuntimeConfig() {
  const envPortRaw = parseInt(process.env.MYSQL_PORT || '', 10);
  const envPort = Number.isInteger(envPortRaw) && envPortRaw > 0 && envPortRaw <= 65535 ? envPortRaw : null;

  let queriedPort = null;
  let skipNetworking = false;

  const querySql = "SHOW VARIABLES WHERE Variable_name IN ('port', 'skip_networking');";
  let stdout = '';

  try {
    const res = await execFileAsync('mariadb', ['-N', '-e', querySql], { timeout: 5000 });
    stdout = res.stdout || '';
  } catch (_) {
    try {
      const res = await execFileAsync('mysql', ['-N', '-e', querySql], { timeout: 5000 });
      stdout = res.stdout || '';
    } catch (_) {
      // CLI unavailable or unreachable; fall back cleanly
    }
  }

  if (stdout) {
    for (const line of stdout.split('\n')) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 2) continue;
      const key = parts[0].toLowerCase();
      const val = parts[1].trim();
      if (key === 'skip_networking') {
        if (['on', '1', 'true'].includes(val.toLowerCase())) {
          skipNetworking = true;
        }
      } else if (key === 'port') {
        const parsed = parseInt(val, 10);
        if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
          queriedPort = parsed;
        }
      }
    }
  }

  return {
    port: envPort || queriedPort || 3306,
    skipNetworking
  };
}

/**
 * Ensure host MariaDB/MySQL or PostgreSQL is reachable from Docker bridge containers
 * across both Ubuntu (UFW) and AlmaLinux (firewalld).
 */
async function ensureDockerHostDbConnectivity(dbType) {
  const normalizedType = String(dbType || '').toLowerCase();
  if (!normalizedType || normalizedType === 'none') {
    return { ok: true, skipped: true };
  }

  let port = normalizedType === 'postgres' || normalizedType === 'postgresql' ? 5432 : 3306;

  if (normalizedType === 'mysql' || normalizedType === 'mariadb') {
    const mysqlRuntime = await module.exports.detectMysqlRuntimeConfig();
    if (mysqlRuntime.skipNetworking) {
      throw new Error(
        'MariaDB/MySQL TCP networking is disabled (skip-networking=ON). Disable "skip-networking" in your MariaDB/MySQL configuration (e.g., /etc/my.cnf.d/ or /etc/mysql/) and restart the mariadb service before deploying database-backed apps.'
      );
    }
    port = mysqlRuntime.port || 3306;
  }

  const { gatewayIp, bridgeSubnet } = await resolveDockerBridgeGateway();

  // 1. Ensure OS-agnostic firewall allows docker0 -> DB port
  const firewallInfo = await ensureFirewallDockerBridgeRule(port, bridgeSubnet);

  // 2. Check DB bind-address & auto-configure isolated drop-in for MariaDB/MySQL when bound to 127.0.0.1 only
  let bindReconfigured = false;
  if (normalizedType === 'mysql' || normalizedType === 'mariadb') {
    const listenState = await checkDbListeningOnAddress(port, gatewayIp);
    if (listenState.boundLoopbackOnly) {
      if (!firewallInfo.active || !firewallInfo.blocksExternalPort) {
        throw new Error(
          `MariaDB/MySQL is bound exclusively to 127.0.0.1:${port}, and host firewall is not actively blocking external port ${port}. Refusing to set bind-address = 0.0.0.0 without firewall protection. Enable UFW/firewalld or bind MariaDB to ${gatewayIp}.`
        );
      }

      const osInfo = osAdapter.getOsInfo();
      let dropInPath;
      if (osInfo.family === 'rhel') {
        dropInPath = '/etc/my.cnf.d/99-nexuscontrol-docker.cnf';
      } else {
        dropInPath = fs.existsSync('/etc/mysql/mariadb.conf.d')
          ? '/etc/mysql/mariadb.conf.d/99-nexuscontrol-docker.cnf'
          : '/etc/mysql/mysql.conf.d/99-nexuscontrol-docker.cnf';
      }

      fs.mkdirSync(path.dirname(dropInPath), { recursive: true });
      fs.writeFileSync(
        dropInPath,
        `# Managed by NexusControl - Allow Docker bridge containers to reach host MariaDB/MySQL\n[mysqld]\nbind-address = 0.0.0.0\n`,
        'utf8'
      );

      // Restart mariadb or mysql service
      try {
        await execFileAsync('systemctl', ['restart', 'mariadb'], { timeout: 20000 });
      } catch (_) {
        await execFileAsync('systemctl', ['restart', 'mysql'], { timeout: 20000 });
      }
      bindReconfigured = true;
    }
  }

  // 3. Live TCP readiness probe from bridge gateway IP before launching container
  const tcpReachable = await module.exports.probeTcpPort(gatewayIp, port, 3000);
  if (!tcpReachable) {
    throw new Error(
      `Database (${normalizedType}) is not reachable on Docker bridge ${gatewayIp}:${port}. Verify firewall allows docker0 and database listens on ${gatewayIp} or 0.0.0.0.`
    );
  }

  return {
    ok: true,
    dbType: normalizedType,
    port,
    gatewayIp,
    bridgeSubnet,
    firewall: firewallInfo,
    bindReconfigured
  };
}

// =========================================================================
// Post-Deploy Container Readiness Monitor & Log Retrieval
// =========================================================================

/**
 * Safely update installed_apps status & health_detail in SQLite
 */
function updateAppHealthStatus(appId, status, healthDetail = null) {
  try {
    const stmt = dbModule.db.prepare(`
      UPDATE installed_apps
      SET status = ?, health_detail = ?, last_error = ?, updated_at = ?
      WHERE id = ?
    `);
    stmt.run(status, healthDetail, status === 'unhealthy' ? healthDetail : null, Date.now(), appId);
  } catch (err) {
    // Ignore teardown errors during shutdown/tests
  }
}

/**
 * Probe local HTTP port using native Node http.get
 */
function probeHttpReadiness(hostPort, timeoutMs = 3000) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const req = http.get(
      {
        hostname: '127.0.0.1',
        port: hostPort,
        path: '/',
        timeout: timeoutMs
      },
      (res) => {
        res.resume();
        const code = res.statusCode || 0;
        done({ ready: code > 0 && code < 500, statusCode: code });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      done({ ready: false, error: 'timeout' });
    });

    req.on('error', (err) => {
      done({ ready: false, error: err.message });
    });
  });
}

/**
 * Capture tail of Docker container logs safely
 */
async function fetchContainerLogTail(containerName, tail = 40) {
  try {
    const safeTail = Math.max(1, Math.min(1000, parseInt(tail, 10) || 40));
    const { stdout, stderr } = await execFileAsync(
      'docker',
      ['logs', '--tail', String(safeTail), containerName],
      { timeout: 15000, maxBuffer: 2 * 1024 * 1024 }
    );
    const combined = [stdout, stderr].filter(Boolean).join('\n').trim();
    return combined || '(No container log output yet)';
  } catch (err) {
    return err.stderr || err.message || 'Unable to retrieve container logs.';
  }
}

/**
 * Cancel an active background readiness monitor for an app
 */
function cancelAppReadinessMonitor(appId) {
  const monitor = activeMonitors.get(appId);
  if (monitor) {
    monitor.cancelled = true;
    if (monitor.timer) clearTimeout(monitor.timer);
    activeMonitors.delete(appId);
  }
}

/**
 * Background readiness monitor polling container state and HTTP port every 3s (max 120s)
 */
async function monitorAppReadiness(appId, containerName, hostPort, options = {}) {
  const pollIntervalMs = options.pollIntervalMs !== undefined ? options.pollIntervalMs : 3000;
  const maxDurationMs = options.maxDurationMs !== undefined ? options.maxDurationMs : 120000;
  const httpTimeoutMs = options.httpTimeoutMs !== undefined ? options.httpTimeoutMs : 3000;

  cancelAppReadinessMonitor(appId);
  const stateObj = { cancelled: false, timer: null };
  activeMonitors.set(appId, stateObj);

  const startedAt = Date.now();

  try {
    while (!stateObj.cancelled) {
      // 1. Check container runtime state via docker inspect
      let containerState = '';
      try {
        const { stdout } = await execFileAsync(
          'docker',
          ['inspect', '--format', '{{.State.Status}}', containerName],
          { timeout: 10000 }
        );
        containerState = stdout.trim().toLowerCase();
      } catch (inspectErr) {
        containerState = 'missing';
      }

      if (containerState === 'exited' || containerState === 'dead') {
        const logs = await fetchContainerLogTail(containerName, 40);
        const detail = `Container ${containerState} during initialization.\n${logs}`;
        updateAppHealthStatus(appId, 'unhealthy', detail);
        activeMonitors.delete(appId);
        return { status: 'unhealthy', reason: `Container ${containerState}`, logs };
      }

      // 2. Probe HTTP endpoint on 127.0.0.1:<hostPort>
      const httpProbe = await module.exports.probeHttpReadiness(hostPort, httpTimeoutMs);
      if (httpProbe.ready) {
        updateAppHealthStatus(appId, 'running', null);
        activeMonitors.delete(appId);
        return { status: 'running', statusCode: httpProbe.statusCode };
      }

      // Check deadline
      if (Date.now() - startedAt >= maxDurationMs) {
        const logs = await fetchContainerLogTail(containerName, 40);
        const detail = `Application did not respond with HTTP <500 within ${Math.round(maxDurationMs / 1000)}s.\n${logs}`;
        updateAppHealthStatus(appId, 'unhealthy', detail);
        activeMonitors.delete(appId);
        return { status: 'unhealthy', reason: 'Readiness probe timeout', logs };
      }

      // Wait pollIntervalMs before next check (unref timer so process can exit cleanly)
      await new Promise((resolve) => {
        stateObj.timer = setTimeout(resolve, pollIntervalMs);
        if (typeof stateObj.timer.unref === 'function') {
          stateObj.timer.unref();
        }
      });
    }

    return { status: 'cancelled' };
  } finally {
    if (activeMonitors.get(appId) === stateObj) {
      activeMonitors.delete(appId);
    }
  }
}

/**
 * Retrieve container logs for an installed app by ID or domain
 */
async function getAppLogs(idOrDomain, tail = 50) {
  if (!idOrDomain) {
    const err = new Error('Application ID or domain is required.');
    err.status = 400;
    throw err;
  }

  const app = getInstalledAppByIdOrDomain(idOrDomain);
  if (!app) {
    const err = new Error(`Application "${idOrDomain}" was not found.`);
    err.status = 404;
    throw err;
  }

  const targetContainer = app.container_name || app.container_id;
  if (!targetContainer) {
    return {
      id: app.id,
      domain: app.domain,
      appName: app.app_name,
      status: app.status,
      healthDetail: app.health_detail || app.last_error || null,
      logs: '(No container associated with this app record)'
    };
  }

  const logs = await fetchContainerLogTail(targetContainer, tail);
  return {
    id: app.id,
    domain: app.domain,
    appName: app.app_name,
    containerName: targetContainer,
    status: app.status,
    healthDetail: app.health_detail || app.last_error || null,
    logs
  };
}

/**
 * Provisioning Pipeline: Orchestrates Database, Docker, Volumes, and Nginx vHost
 */
async function installApp({
  appId,
  domain,
  adminEmail = '',
  adminPassword = '',
  customEnv = {},
  enableSSL = false
}) {
  if (!appId || typeof appId !== 'string') {
    throw new Error('Application ID is required.');
  }

  const catalogApp = getCatalogApp(appId.trim());
  if (!catalogApp) {
    throw new Error(`Unsupported application ID "${appId}". Choose an app from the catalog.`);
  }

  if (!domain || !vhostEngine.isValidDomain(domain)) {
    throw new Error(`Invalid or malformed domain name "${domain}". Example: myapp.example.com`);
  }

  const cleanDomain = domain.trim().toLowerCase();

  // Guard against domain collision in installed_apps
  const existingApp = getInstalledAppByIdOrDomain(cleanDomain);
  if (existingApp) {
    throw new Error(`Domain "${cleanDomain}" is already used by installed app "${existingApp.app_name}".`);
  }

  // Guard against collision in existing vHosts (non-throwing existence check)
  let existingVhost = null;
  if (typeof vhostEngine.findVHostFile === 'function') {
    existingVhost = vhostEngine.findVHostFile(cleanDomain);
  } else {
    try {
      existingVhost = vhostEngine.getVHostConfig(cleanDomain);
    } catch (vhostLookupErr) {
      if (!/does not exist/i.test(vhostLookupErr.message)) {
        throw vhostLookupErr;
      }
    }
  }
  if (existingVhost) {
    throw new Error(`Domain "${cleanDomain}" is already configured in Nginx virtual hosts.`);
  }

  const rollbackActions = [];

  let allocatedPort = null;
  let dbDetails = { type: catalogApp.requiredDb, name: null, user: null, pass: null, host: '172.17.0.1:3306' };
  let appDataDir = null;
  let containerName = null;
  let containerId = null;

  try {
    // -------------------------------------------------------------
    // Step 1: Database Allocation (if required)
    // -------------------------------------------------------------
    if (catalogApp.requiredDb === 'mysql') {
      if (!mysqlEngine.isMysqlInstalled()) {
        throw new Error('MySQL / MariaDB is not installed on this server. Please install it first.');
      }

      const mysqlRuntime = await module.exports.detectMysqlRuntimeConfig();
      if (mysqlRuntime.skipNetworking) {
        throw new Error(
          'MariaDB/MySQL TCP networking is disabled (skip-networking=ON). Disable "skip-networking" in your MariaDB/MySQL configuration (e.g., /etc/my.cnf.d/ or /etc/mysql/) and restart the mariadb service before deploying database-backed apps.'
        );
      }

      mysqlEngine.initMysqlSuperuser();
      const pool = mysqlEngine.getPool(mysqlRuntime.port);
      if (!pool) {
        throw new Error('Could not establish connection to MySQL server.');
      }

      const randSuffix = crypto.randomBytes(4).toString('hex');
      const safePrefix = catalogApp.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6);
      const dbName = `app_${safePrefix}_${randSuffix}`;
      const dbUser = `u_${safePrefix}_${randSuffix}`;
      const dbPass = crypto.randomBytes(12).toString('hex');

      await pool.query(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      rollbackActions.push(async () => {
        try {
          await pool.query(`DROP DATABASE IF EXISTS \`${dbName}\``);
        } catch (_) {}
      });

      await pool.query(`CREATE USER '${dbUser}'@'%' IDENTIFIED BY '${dbPass}'`);
      await pool.query(`GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO '${dbUser}'@'%'`);
      await pool.query('FLUSH PRIVILEGES');

      rollbackActions.push(async () => {
        try {
          await pool.query(`DROP USER IF EXISTS '${dbUser}'@'%'`);
          await pool.query('FLUSH PRIVILEGES');
        } catch (_) {}
      });

      dbDetails = {
        type: 'mysql',
        name: dbName,
        user: dbUser,
        pass: dbPass,
        host: `172.17.0.1:${mysqlRuntime.port}`
      };
    } else if (catalogApp.requiredDb === 'postgres') {
      const pool = postgresEngine.getPool();
      if (!pool) {
        throw new Error('PostgreSQL engine is not active or configured on this server.');
      }

      const randSuffix = crypto.randomBytes(4).toString('hex');
      const safePrefix = catalogApp.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6);
      const dbName = `app_${safePrefix}_${randSuffix}`;
      const dbUser = `u_${safePrefix}_${randSuffix}`;
      const dbPass = crypto.randomBytes(12).toString('hex');

      await pool.query(`CREATE USER ${dbUser} WITH PASSWORD '${dbPass}'`);
      rollbackActions.push(async () => {
        try {
          await pool.query(`DROP USER IF EXISTS ${dbUser}`);
        } catch (_) {}
      });

      await pool.query(`CREATE DATABASE ${dbName} OWNER ${dbUser}`);
      rollbackActions.push(async () => {
        try {
          await pool.query(`DROP DATABASE IF EXISTS ${dbName}`);
        } catch (_) {}
      });

      dbDetails = {
        type: 'postgres',
        name: dbName,
        user: dbUser,
        pass: dbPass,
        host: '172.17.0.1:5432'
      };
    }

    // -------------------------------------------------------------
    // Step 1b: Docker-to-Host Database Bridge Connectivity Guard
    // -------------------------------------------------------------
    if (catalogApp.requiredDb && catalogApp.requiredDb !== 'none') {
      const bridgeInfo = await module.exports.ensureDockerHostDbConnectivity(catalogApp.requiredDb);
      if (bridgeInfo && bridgeInfo.gatewayIp && bridgeInfo.port) {
        dbDetails.host = `${bridgeInfo.gatewayIp}:${bridgeInfo.port}`;
      }
    }

    // -------------------------------------------------------------
    // Step 2: Port Allocation
    // -------------------------------------------------------------
    allocatedPort = await portInspector.findNextAvailablePort(8080, 9999);

    // -------------------------------------------------------------
    // Step 3: Persistent Storage Directories
    // -------------------------------------------------------------
    appDataDir = path.join(APPDATA_BASE_DIR, cleanDomain);
    fs.mkdirSync(appDataDir, { recursive: true });
    rollbackActions.push(async () => {
      try {
        fs.rmSync(appDataDir, { recursive: true, force: true });
      } catch (_) {}
    });

    for (const vol of catalogApp.volumes || []) {
      const hostSub = path.join(appDataDir, vol.hostSubdir);
      fs.mkdirSync(hostSub, { recursive: true });
    }

    // -------------------------------------------------------------
    // Step 4: Container Deployment via Docker
    // -------------------------------------------------------------
    const randStr = crypto.randomBytes(3).toString('hex');
    containerName = `nexus_app_${catalogApp.id}_${randStr}`;

    const envConfig = catalogApp.envBuilder({
      dbHost: dbDetails.host,
      dbName: dbDetails.name,
      dbUser: dbDetails.user,
      dbPass: dbDetails.pass,
      domain: cleanDomain,
      adminEmail,
      adminPassword
    });

    const finalEnv = { ...envConfig, ...customEnv };

    const dockerArgs = [
      'run', '-d',
      '--name', containerName,
      '--restart', 'unless-stopped',
      '-p', `127.0.0.1:${allocatedPort}:${catalogApp.internalPort}`,
      '--add-host', 'host.docker.internal:host-gateway'
    ];

    // Volume bindings
    for (const vol of catalogApp.volumes || []) {
      const hostSub = path.join(appDataDir, vol.hostSubdir);
      dockerArgs.push('-v', `${hostSub}:${vol.containerPath}`);
    }

    // Environment variables
    for (const [key, val] of Object.entries(finalEnv)) {
      if (val !== undefined && val !== null) {
        dockerArgs.push('-e', `${key}=${String(val)}`);
      }
    }

    // Target image
    dockerArgs.push(catalogApp.image);

    // Zombie cleanup: register container removal BEFORE docker run so failed/Created containers are always purged
    rollbackActions.push(async () => {
      try {
        await execFileAsync('docker', ['rm', '-f', containerName], { timeout: 15000 });
      } catch (_) {}
    });

    const { stdout: runStdout } = await execFileAsync('docker', dockerArgs, { timeout: 180000 });
    containerId = runStdout.trim().split('\n').pop().trim();

    // -------------------------------------------------------------
    // Step 5: App-Grade Reverse Proxy Wiring via Nginx
    // -------------------------------------------------------------
    await vhostEngine.createOrUpdateVHost(cleanDomain, {
      type: 'proxy',
      target: `http://127.0.0.1:${allocatedPort}`,
      appTemplate: catalogApp.id,
      clientMaxBodySize: catalogApp.id === 'nextcloud' ? '10G' : '512M',
      proxyConnectTimeout: '60s',
      proxySendTimeout: '300s',
      proxyReadTimeout: '300s',
      proxyRequestBuffering: 'off',
      supportWebSocket: true,
      supportSse: true
    });

    rollbackActions.push(async () => {
      try {
        if (typeof vhostEngine.vhostExists === 'function' && !vhostEngine.vhostExists(cleanDomain)) {
          return;
        }
        await vhostEngine.deleteVHost(cleanDomain);
      } catch (vhostDelErr) {
        if (!/does not exist|not found/i.test(vhostDelErr.message || '')) {
          console.warn(`[AppHub] Rollback vHost deletion warning for ${cleanDomain}:`, vhostDelErr.message);
        }
      }
      try {
        await vhostEngine.reloadNginx();
      } catch (_) {}
    });

    // -------------------------------------------------------------
    // Step 6: State Tracking in SQLite (starts as 'booting')
    // -------------------------------------------------------------
    const appIdRecord = `app_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = Date.now();

    const insertStmt = dbModule.db.prepare(`
      INSERT INTO installed_apps (
        id, app_id, app_name, domain, container_id, container_name,
        host_port, internal_port, db_type, db_name, db_user, db_pass,
        admin_email, status, data_dir, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertStmt.run(
      appIdRecord,
      catalogApp.id,
      catalogApp.name,
      cleanDomain,
      containerId,
      containerName,
      allocatedPort,
      catalogApp.internalPort,
      dbDetails.type,
      dbDetails.name,
      dbDetails.user,
      dbDetails.pass,
      adminEmail || null,
      'booting',
      appDataDir,
      now,
      now
    );

    rollbackActions.push(async () => {
      try {
        const delStmt = dbModule.db.prepare('DELETE FROM installed_apps WHERE id = ?');
        delStmt.run(appIdRecord);
      } catch (_) {}
    });

    // -------------------------------------------------------------
    // Step 7: Auto-SSL Hook (Optional Let's Encrypt Provisioning)
    // -------------------------------------------------------------
    let sslResult = null;
    if (Boolean(enableSSL)) {
      try {
        const certbotStatus = await sslEngine.checkCertbotStatus();
        if (certbotStatus.isInstalled) {
          const emailToUse = (adminEmail && sslEngine.isValidEmail(adminEmail))
            ? adminEmail
            : `admin@${cleanDomain}`;
          sslResult = await sslEngine.provisionCert(cleanDomain, emailToUse);
        } else {
          sslResult = { warning: 'Certbot is not installed on this host. App deployed over HTTP.' };
        }
      } catch (sslErr) {
        console.warn(`[AppHub] Auto-SSL provisioning notice for ${cleanDomain}:`, sslErr.message);
        sslResult = { warning: `SSL provisioning skipped: ${sslErr.message}. App is accessible via HTTP.` };
      }
    }

    // -------------------------------------------------------------
    // Step 8: Background Post-Deploy Container Readiness Monitor
    // -------------------------------------------------------------
    Promise.resolve(
      module.exports.monitorAppReadiness(appIdRecord, containerName, allocatedPort)
    ).catch((monErr) => {
      console.warn(`[AppHub] Readiness monitor error for ${cleanDomain}:`, monErr.message);
    });

    return {
      success: true,
      id: appIdRecord,
      appId: catalogApp.id,
      appName: catalogApp.name,
      domain: cleanDomain,
      status: 'booting',
      containerId: containerId ? containerId.slice(0, 12) : null,
      containerName,
      hostPort: allocatedPort,
      dbDetails: {
        type: dbDetails.type,
        name: dbDetails.name,
        user: dbDetails.user
      },
      url: (sslResult && sslResult.success) ? `https://${cleanDomain}` : `http://${cleanDomain}`,
      ssl: sslResult
    };
  } catch (err) {
    console.error(`[AppHub] Installation of ${appId} for ${cleanDomain} failed:`, err.message);

    // Execute rollback in reverse order — each step isolated so rollback never masks the root error
    for (const action of [...rollbackActions].reverse()) {
      try {
        await action();
      } catch (rollbackErr) {
        console.warn('[AppHub] Rollback step warning:', rollbackErr.message);
      }
    }

    throw new Error(`App installation failed: ${err.message}`);
  }
}

/**
 * Teardown Pipeline: Destroys Container, Drops vHost, Drops Database & Cleans SQLite
 */
async function uninstallApp(idOrDomain) {
  if (!idOrDomain) {
    throw new Error('Installed app ID or domain is required.');
  }

  const app = getInstalledAppByIdOrDomain(idOrDomain);
  if (!app) {
    throw new Error(`Application "${idOrDomain}" was not found in installed apps.`);
  }

  cancelAppReadinessMonitor(app.id);

  const errors = [];

  // 1. Stop and remove Docker container
  try {
    const target = app.container_name || app.container_id;
    if (target) {
      await execFileAsync('docker', ['rm', '-f', target], { timeout: 20000 });
    }
  } catch (err) {
    console.warn(`[AppHub] Failed removing container for ${app.domain}:`, err.message);
    errors.push(`Docker: ${err.message}`);
  }

  // 2. Delete Nginx vHost and reload (ignore if already deleted)
  try {
    if (typeof vhostEngine.vhostExists !== 'function' || vhostEngine.vhostExists(app.domain)) {
      await vhostEngine.deleteVHost(app.domain);
    }
  } catch (err) {
    if (!/does not exist|not found/i.test(err.message || '')) {
      console.warn(`[AppHub] Failed removing vhost for ${app.domain}:`, err.message);
      errors.push(`Nginx: ${err.message}`);
    }
  }

  // 3. Drop Database and User
  if (app.db_type === 'mysql' && app.db_name) {
    try {
      const pool = mysqlEngine.getPool();
      if (pool) {
        await pool.query(`DROP DATABASE IF EXISTS \`${app.db_name}\``);
        if (app.db_user) {
          await pool.query(`DROP USER IF EXISTS '${app.db_user}'@'%'`);
          await pool.query('FLUSH PRIVILEGES');
        }
      }
    } catch (err) {
      console.warn(`[AppHub] Failed dropping MySQL database ${app.db_name}:`, err.message);
      errors.push(`Database: ${err.message}`);
    }
  } else if (app.db_type === 'postgres' && app.db_name) {
    try {
      const pool = postgresEngine.getPool();
      if (pool) {
        await pool.query(`DROP DATABASE IF EXISTS ${app.db_name}`);
        if (app.db_user) {
          await pool.query(`DROP USER IF EXISTS ${app.db_user}`);
        }
      }
    } catch (err) {
      console.warn(`[AppHub] Failed dropping Postgres database ${app.db_name}:`, err.message);
      errors.push(`Database: ${err.message}`);
    }
  }

  // 4. Clean up persistent data directory if exists
  if (app.data_dir && fs.existsSync(app.data_dir)) {
    try {
      fs.rmSync(app.data_dir, { recursive: true, force: true });
    } catch (err) {
      console.warn(`[AppHub] Failed cleaning directory ${app.data_dir}:`, err.message);
    }
  }

  // 5. Delete entry from SQLite
  try {
    const deleteStmt = dbModule.db.prepare('DELETE FROM installed_apps WHERE id = ?');
    deleteStmt.run(app.id);
  } catch (err) {
    console.error(`[AppHub] Failed deleting database record for ${app.id}:`, err.message);
    throw new Error(`Failed to clean app record: ${err.message}`);
  }

  return {
    success: true,
    id: app.id,
    domain: app.domain,
    appName: app.app_name,
    warnings: errors.length > 0 ? errors : undefined
  };
}

module.exports = {
  APP_CATALOG,
  getCatalog,
  getCatalogApp,
  listInstalledApps,
  getInstalledAppByIdOrDomain,
  installApp,
  uninstallApp,
  detectMysqlRuntimeConfig,
  ensureDockerHostDbConnectivity,
  resolveDockerBridgeGateway,
  ensureFirewallDockerBridgeRule,
  checkDbListeningOnAddress,
  probeTcpPort,
  probeHttpReadiness,
  monitorAppReadiness,
  cancelAppReadinessMonitor,
  getAppLogs,
  APPDATA_BASE_DIR
};
