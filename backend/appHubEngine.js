const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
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

const APPDATA_BASE_DIR = process.env.APPHUB_DATA_DIR || '/opt/NexusControl/appdata';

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
      status: isRunning ? 'running' : container ? container.State : 'offline',
      state: container ? container.Status : 'Container not found',
      cpuPercent: metrics ? metrics.cpuPercent : 0,
      memoryUsage: metrics ? metrics.memoryUsage : { used: 0, limit: 0, percent: 0 },
      dataDir: app.data_dir,
      createdAt: app.created_at,
      updatedAt: app.updated_at
    };
  });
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

      mysqlEngine.initMysqlSuperuser();
      const pool = mysqlEngine.getPool();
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
        host: '172.17.0.1:3306'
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

    const { stdout: runStdout } = await execFileAsync('docker', dockerArgs, { timeout: 180000 });
    containerId = runStdout.trim().split('\n').pop().trim();

    rollbackActions.push(async () => {
      try {
        await execFileAsync('docker', ['rm', '-f', containerName], { timeout: 15000 });
      } catch (_) {}
    });

    // -------------------------------------------------------------
    // Step 5: Reverse Proxy Wiring via Nginx
    // -------------------------------------------------------------
    await vhostEngine.createOrUpdateVHost(cleanDomain, {
      type: 'proxy',
      target: `http://127.0.0.1:${allocatedPort}`,
      clientMaxBodySize: '100M',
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
    // Step 6: State Tracking in SQLite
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
      'running',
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

    return {
      success: true,
      id: appIdRecord,
      appId: catalogApp.id,
      appName: catalogApp.name,
      domain: cleanDomain,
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
  APPDATA_BASE_DIR
};
