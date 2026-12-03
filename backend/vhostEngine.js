const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const https = require('node:https');
const dns = require('node:dns').promises;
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

const NGINX_CONF_DIR = process.env.NGINX_CONF_DIR || '/etc/nginx/conf.d';
const NGINX_SITES_ENABLED_DIR = process.env.NGINX_SITES_ENABLED_DIR || '/etc/nginx/sites-enabled';
const NGINX_SITES_AVAILABLE_DIR = process.env.NGINX_SITES_AVAILABLE_DIR || '/etc/nginx/sites-available';
const TMP_STAGE_FILE = process.env.TMP_STAGE_FILE || '/tmp/nexus_vhost_stage.conf';
const SIGNATURE_HEADER = '# Managed by NexusControl - Do Not Edit Manually Outside UI';

function getActiveNginxConfDir() {
  return process.env.NGINX_CONF_DIR || NGINX_CONF_DIR;
}

function getActiveSitesEnabledDir() {
  return process.env.NGINX_SITES_ENABLED_DIR || NGINX_SITES_ENABLED_DIR;
}

function getActiveSitesAvailableDir() {
  return process.env.NGINX_SITES_AVAILABLE_DIR || NGINX_SITES_AVAILABLE_DIR;
}

function isPathInsideDir(targetPath, baseDir) {
  const normBase = path.resolve(baseDir);
  const normTarget = path.resolve(targetPath);
  return normTarget === normBase || normTarget.startsWith(normBase.endsWith(path.sep) ? normBase : normBase + path.sep);
}

/**
 * Strictly enforce that a resolved Nginx config file stays inside allowed Nginx directories
 */
function assertSafeNginxConfigPath(filePath) {
  if (!filePath || typeof filePath !== 'string' || filePath.includes('\0')) {
    const err = new Error('Forbidden: Invalid Nginx configuration path.');
    err.status = 403;
    throw err;
  }

  const allowedDirs = [
    path.resolve(getActiveNginxConfDir()),
    path.resolve(getActiveSitesEnabledDir())
  ];

  const normPath = path.resolve(filePath);
  const insideDirect = allowedDirs.some((dir) => isPathInsideDir(normPath, dir));
  if (!insideDirect) {
    const err = new Error('Forbidden: Nginx configuration path is outside allowed directories.');
    err.status = 403;
    throw err;
  }

  // If the file is a symlink (common in /etc/nginx/sites-enabled -> sites-available), ensure realpath also stays inside allowed dirs
  try {
    const real = fs.realpathSync(normPath);
    const allowedRealDirs = [...allowedDirs, path.resolve(getActiveSitesAvailableDir())];
    if (!allowedRealDirs.some((dir) => isPathInsideDir(real, dir))) {
      const err = new Error('Forbidden: Symlink target escapes allowed Nginx configuration directories.');
      err.status = 403;
      throw err;
    }
  } catch (err) {
    if (err.status === 403) throw err;
  }

  return normPath;
}

// Dynamic IPv4 Cache (15-minute TTL, zero hardcoded personal IPs)
const PUBLIC_IP_CACHE_TTL_MS = 15 * 60 * 1000;
let cachedPublicIpv4 = null;
let cachedPublicIpv4At = 0;

// RFC-compliant domain validation regex
const DOMAIN_REGEX = /^([a-zA-Z0-9]([a-zA-Z0-9\-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/;

/**
 * Strictly validate an IPv4 address string
 */
function isValidIpv4(ip) {
  if (!ip || typeof ip !== 'string') return false;
  const trimmed = ip.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    if (part.length > 1 && part.startsWith('0')) return false;
    const num = Number(part);
    return num >= 0 && num <= 255;
  });
}

/**
 * Fetch plain-text IPv4 from a lightweight HTTPS endpoint using family: 4
 */
function fetchIpv4FromEndpoint(url, timeoutMs = 3000) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    try {
      const req = https.get(url, { family: 4, timeout: timeoutMs }, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return done(null);
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
          if (body.length > 128) {
            req.destroy();
            done(null);
          }
        });
        res.on('end', () => {
          const candidate = body.trim();
          done(isValidIpv4(candidate) ? candidate : null);
        });
      });

      req.on('timeout', () => {
        req.destroy();
        done(null);
      });
      req.on('error', () => done(null));
    } catch (_) {
      done(null);
    }
  });
}

/**
 * Dynamically resolve the host's public IPv4 address:
 * 1. process.env.SERVER_PUBLIC_IP (if valid IPv4)
 * 2. 15-minute in-memory cache
 * 3. Native https.get with { family: 4, timeout: 3000 } to api.ipify.org -> fallback ifconfig.me/ip
 * 4. First external non-internal IPv4 address from os.networkInterfaces(), or null
 */
async function getServerPublicIpv4(options = {}) {
  const envIp = (process.env.SERVER_PUBLIC_IP || '').trim();
  if (isValidIpv4(envIp)) {
    return envIp;
  }

  if (
    !options.bypassCache &&
    cachedPublicIpv4 &&
    Date.now() - cachedPublicIpv4At < PUBLIC_IP_CACHE_TTL_MS
  ) {
    return cachedPublicIpv4;
  }

  // Try IPv4-forced public IP discovery endpoints
  const endpoints = ['https://api.ipify.org', 'https://ifconfig.me/ip'];
  for (const endpoint of endpoints) {
    const detected = await fetchIpv4FromEndpoint(endpoint, 3000);
    if (detected) {
      cachedPublicIpv4 = detected;
      cachedPublicIpv4At = Date.now();
      return detected;
    }
  }

  // Final fallback: external non-internal IPv4 interface
  try {
    const interfaces = os.networkInterfaces();
    for (const ifaceList of Object.values(interfaces || {})) {
      if (!Array.isArray(ifaceList)) continue;
      for (const addr of ifaceList) {
        if (!addr || addr.internal) continue;
        const isV4 = addr.family === 'IPv4' || addr.family === 4;
        if (isV4 && isValidIpv4(addr.address)) {
          cachedPublicIpv4 = addr.address;
          cachedPublicIpv4At = Date.now();
          return addr.address;
        }
      }
    }
  } catch (_) {}

  return null;
}

/**
 * Reset in-memory public IPv4 cache (useful for testing / IP rotation)
 */
function clearPublicIpCache() {
  cachedPublicIpv4 = null;
  cachedPublicIpv4At = 0;
}

/**
 * Detect brownfield Nginx setups where active config files bind explicitly to `<publicIp>:80` or `<publicIp>:443`.
 */
function detectIpSpecificNginxListen(publicIp, confDir = NGINX_CONF_DIR) {
  if (!isValidIpv4(publicIp) || !confDir || !fs.existsSync(confDir)) {
    return false;
  }

  const escapedIp = publicIp.replace(/\./g, '\\.');
  const listenRegex = new RegExp(`^\\s*listen\\s+${escapedIp}:(80|443)\\b`, 'm');

  try {
    const files = fs.readdirSync(confDir);
    for (const file of files) {
      if (!file.endsWith('.conf')) continue;
      if (file.startsWith('nexus_vhost_stage_')) continue;

      const fullPath = path.join(confDir, file);
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) continue;
        const content = fs.readFileSync(fullPath, 'utf8');
        if (listenRegex.test(content)) {
          return true;
        }
      } catch (_) {}
    }
  } catch (_) {}

  return false;
}

/**
 * Validate input domain name strictly
 */
function isValidDomain(domain) {
  if (!domain || typeof domain !== 'string') return false;
  const trimmed = domain.trim().toLowerCase();
  if (trimmed.length > 253) return false;
  // Disallow command injection / dangerous characters
  if (/[;&`$|\s<>]/.test(trimmed)) return false;
  return DOMAIN_REGEX.test(trimmed);
}

/**
 * Execute nginx -t to test configuration syntax
 */
async function testNginxSyntax() {
  try {
    const { stdout, stderr } = await execFileAsync('nginx', ['-t']);
    return { ok: true, stdout, stderr };
  } catch (err) {
    return {
      ok: false,
      stdout: err.stdout || '',
      stderr: err.stderr || err.message || 'Nginx syntax validation failed'
    };
  }
}

/**
 * Reload Nginx web server
 */
async function reloadNginx() {
  try {
    await execFileAsync('systemctl', ['reload', 'nginx']);
    return { ok: true };
  } catch (err) {
    // Fallback if systemctl is unavailable or fails
    try {
      await execFileAsync('nginx', ['-s', 'reload']);
      return { ok: true };
    } catch (fallbackErr) {
      throw new Error(`Failed to reload Nginx: ${err.message || fallbackErr.message}`);
    }
  }
}

/**
 * Render Nginx vHost configuration text
 */
function renderVHostTemplate(domain, config = {}) {
  const {
    type = 'proxy',
    target = 'http://127.0.0.1:8888',
    appId = null,
    appTemplate = null,
    supportWebSocket = true,
    supportSse = true,
    redirectCode = 301,
    webRoot = `/var/www/${domain}/html`,
    ssl = false,
    certPath = `/etc/letsencrypt/live/${domain}/fullchain.pem`,
    keyPath = `/etc/letsencrypt/live/${domain}/privkey.pem`,
    proxyConnectTimeout,
    proxySendTimeout,
    proxyReadTimeout,
    proxyRequestBuffering,
    ipSpecificListenIp = null
  } = config;

  const listenIp = isValidIpv4(ipSpecificListenIp) ? ipSpecificListenIp.trim() : null;
  const httpListenBlock = listenIp
    ? `    listen 80;\n    listen ${listenIp}:80;\n    listen [::]:80;`
    : `    listen 80;\n    listen [::]:80;`;
  const httpsListenBlock = listenIp
    ? `    listen 443 ssl;\n    listen ${listenIp}:443 ssl;\n    listen [::]:443 ssl;`
    : `    listen 443 ssl;\n    listen [::]:443 ssl;`;

  const resolvedAppTemplate = (appTemplate || appId || '').toString().trim().toLowerCase() || null;
  const isAppProfile = Boolean(resolvedAppTemplate);

  // App-grade upload size defaults: 10G for Nextcloud, 512M for other Web Apps Hub deployments
  const resolvedBodySize = config.clientMaxBodySize !== undefined && config.clientMaxBodySize !== null && config.clientMaxBodySize !== ''
    ? config.clientMaxBodySize
    : (resolvedAppTemplate === 'nextcloud' ? '10G' : (isAppProfile ? '512M' : '0'));

  const connectTimeout = proxyConnectTimeout || '60s';
  const sendTimeout = proxySendTimeout || (isAppProfile ? '300s' : '86400s');
  const readTimeout = proxyReadTimeout || (isAppProfile ? '300s' : '86400s');
  const disableRequestBuffering = proxyRequestBuffering === false || proxyRequestBuffering === 'off' || isAppProfile;

  let bodyDirective = `client_max_body_size ${resolvedBodySize};`;

  let mainLocation = '';
  const appMetaLine = resolvedAppTemplate ? `\n# AppTemplate: ${resolvedAppTemplate}` : '';
  let metadataComment = `# Type: ${type}\n# Target: ${target}\n# BodySize: ${resolvedBodySize}\n# WebSocket: ${!!supportWebSocket}\n# SSE: ${!!supportSse}\n# SSL: ${!!ssl}${appMetaLine}`;

  if (type === 'proxy') {
    let normalizedTarget = target.trim();
    if (!normalizedTarget.startsWith('http://') && !normalizedTarget.startsWith('https://')) {
      normalizedTarget = `http://${normalizedTarget}`;
    }

    const wsConfig = supportWebSocket ? `
        # WebSocket reverse proxy headers
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";` : '';

    const sseConfig = supportSse ? `
        # Server-Sent Events non-buffering & streaming headers
        proxy_buffering off;
        proxy_cache off;
        chunked_transfer_encoding off;` : '';

    const reqBufferLine = disableRequestBuffering ? `
        proxy_request_buffering off;` : '';

    mainLocation = `
    location / {
        proxy_pass ${normalizedTarget};
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_connect_timeout ${connectTimeout};
        proxy_send_timeout ${sendTimeout};
        proxy_read_timeout ${readTimeout};${reqBufferLine}${wsConfig}${sseConfig}
    }`;
  } else if (type === 'static') {
    const rootPath = path.resolve(webRoot.trim());
    metadataComment = `# Type: static\n# Target: ${rootPath}\n# BodySize: ${resolvedBodySize}\n# SSL: ${!!ssl}`;

    mainLocation = `
    root ${rootPath};
    index index.html index.htm;

    location / {
        try_files $uri $uri/ =404;
    }`;
  } else if (type === 'redirect') {
    const code = Number(redirectCode) === 302 ? 302 : 301;
    metadataComment = `# Type: redirect\n# Target: ${target.trim()}\n# Code: ${code}\n# SSL: ${!!ssl}`;

    mainLocation = `
    location / {
        return ${code} ${target.trim()}$request_uri;
    }`;
  } else {
    throw new Error(`Unsupported vHost type: ${type}`);
  }

  if (ssl) {
    return `${SIGNATURE_HEADER}
# Domain: ${domain}
# GeneratedAt: ${new Date().toISOString()}
${metadataComment}

server {
${httpListenBlock}
    server_name ${domain};

    # Let's Encrypt ACME HTTP-01 Challenge Directory (exempt from regex dotfile filters & IP restrictions)
    location ^~ /.well-known/acme-challenge/ {
        allow all;
        root /var/www/html;
    }

    location / {
        return 301 https://$host$request_uri;
    }
}

server {
${httpsListenBlock}
    http2 on;
    server_name ${domain};

    ssl_certificate ${certPath};
    ssl_certificate_key ${keyPath};
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;
    ssl_prefer_server_ciphers on;

    # Let's Encrypt ACME HTTP-01 Challenge Directory (exempt from regex dotfile filters & IP restrictions)
    location ^~ /.well-known/acme-challenge/ {
        allow all;
        root /var/www/html;
    }

    # Upload & Body Size Limits
    ${bodyDirective}
${mainLocation}
}
`;
  }

  return `${SIGNATURE_HEADER}
# Domain: ${domain}
# GeneratedAt: ${new Date().toISOString()}
${metadataComment}

server {
${httpListenBlock}
    server_name ${domain};

    # Let's Encrypt ACME HTTP-01 Challenge Directory (exempt from regex dotfile filters & IP restrictions)
    location ^~ /.well-known/acme-challenge/ {
        allow all;
        root /var/www/html;
    }

    # Upload & Body Size Limits
    ${bodyDirective}
${mainLocation}
}
`;
}

/**
 * Atomic configuration pipeline:
 * 1. Validate domain
 * 2. If static site, ensure root directory exists
 * 3. Write template to staging file (/tmp/nexus_vhost_stage.conf AND conf.d/nexus_vhost_stage_<domain>.conf)
 * 4. Test with nginx -t
 * 5. On failure, rollback immediately & unlink staging file, throw error
 * 6. On success, move staging file to target, unlink /tmp stage, reload nginx
 */
async function createOrUpdateVHost(domain, config = {}) {
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!isValidDomain(cleanDomain)) {
    throw new Error(`Invalid domain name: "${cleanDomain}". Must adhere to RFC standards.`);
  }

  // If static site, create web root directory if missing
  if (config.type === 'static') {
    const rootPath = path.resolve(config.webRoot || `/var/www/${cleanDomain}/html`);
    if (!fs.existsSync(rootPath)) {
      fs.mkdirSync(rootPath, { recursive: true });
      const sampleIndex = path.join(rootPath, 'index.html');
      if (!fs.existsSync(sampleIndex)) {
        fs.writeFileSync(sampleIndex, `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>${cleanDomain} - NexusControl</title>
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #09090b; color: #10b981; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
        .card { background: #18181b; padding: 2.5rem; border-radius: 12px; border: 1px solid #27272a; text-align: center; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.5); }
        h1 { margin: 0 0 1rem; font-size: 2rem; }
        p { color: #a1a1aa; font-family: monospace; }
    </style>
</head>
<body>
    <div class="card">
        <h1>${cleanDomain}</h1>
        <p>Managed by NexusControl Static Engine</p>
    </div>
</body>
</html>`);
      }
    }
  }

  // Brownfield compatibility: detect if existing Nginx vHosts use IP-specific listens (<publicIp>:80 / :443)
  let ipSpecificListenIp = config.ipSpecificListenIp;
  if (ipSpecificListenIp === undefined) {
    const publicIp = await module.exports.getServerPublicIpv4();
    if (publicIp && module.exports.detectIpSpecificNginxListen(publicIp, NGINX_CONF_DIR)) {
      ipSpecificListenIp = publicIp;
    } else {
      ipSpecificListenIp = null;
    }
  }

  const content = renderVHostTemplate(cleanDomain, {
    ...config,
    ipSpecificListenIp
  });

  const targetConf = path.join(NGINX_CONF_DIR, `nexus_vhost_${cleanDomain}.conf`);
  const disabledConf = path.join(NGINX_CONF_DIR, `nexus_vhost_${cleanDomain}.conf.disabled`);
  const stageConf = path.join(NGINX_CONF_DIR, `nexus_vhost_stage_${cleanDomain}.conf`);
  const backupConf = path.join(NGINX_CONF_DIR, `nexus_vhost_${cleanDomain}.conf.bak`);

  // Stage 1: write to /tmp/nexus_vhost_stage.conf
  try {
    fs.writeFileSync(TMP_STAGE_FILE, content, 'utf8');
  } catch (err) {
    // Non-fatal if /tmp write fails, but log
    console.warn(`[vHostEngine] Could not write to ${TMP_STAGE_FILE}:`, err.message);
  }

  // Stage 2: write to conf.d staging file
  fs.writeFileSync(stageConf, content, 'utf8');

  // If an active target configuration already exists, temporarily backup & remove it
  // so nginx -t doesn't complain about conflicting server names on 0.0.0.0:80
  const hadExistingActive = fs.existsSync(targetConf);
  if (hadExistingActive) {
    fs.renameSync(targetConf, backupConf);
  }

  // Stage 3: test configuration syntax
  const testResult = await testNginxSyntax();

  if (!testResult.ok) {
    // Syntax failed: abort and rollback immediately
    try {
      if (fs.existsSync(stageConf)) fs.unlinkSync(stageConf);
      if (fs.existsSync(TMP_STAGE_FILE)) fs.unlinkSync(TMP_STAGE_FILE);
    } catch (_) {}

    // Restore original if was backed up
    if (hadExistingActive && fs.existsSync(backupConf)) {
      try {
        fs.renameSync(backupConf, targetConf);
      } catch (_) {}
    }

    const err = new Error(`Nginx syntax check failed:\n${testResult.stderr}`);
    err.nginxStderr = testResult.stderr;
    err.status = 400;
    throw err;
  }

  // Stage 4: syntax passed, promote stageConf to targetConf
  try {
    fs.renameSync(stageConf, targetConf);
    if (fs.existsSync(backupConf)) {
      fs.unlinkSync(backupConf);
    }
    if (fs.existsSync(disabledConf)) {
      // Clean up disabled version if re-creating
      fs.unlinkSync(disabledConf);
    }
    if (fs.existsSync(TMP_STAGE_FILE)) {
      fs.unlinkSync(TMP_STAGE_FILE);
    }
  } catch (err) {
    // Rollback on filesystem rename error
    if (hadExistingActive && fs.existsSync(backupConf)) {
      fs.renameSync(backupConf, targetConf);
    }
    throw new Error(`Failed to activate virtual host file: ${err.message}`);
  }

  // Reload Nginx
  await reloadNginx();

  return {
    success: true,
    domain: cleanDomain,
    targetFile: targetConf,
    type: config.type || 'proxy',
    target: config.target
  };
}

/**
 * Resiliently locate a vHost configuration file for a domain.
 * 1. Checks canonical NexusControl filenames (`nexus_vhost_<domain>.conf` / `.conf.disabled`) in NGINX_CONF_DIR.
 * 2. Falls back to scanning NGINX_CONF_DIR `.conf` / `.conf.disabled` files by `# Domain:` header or `server_name` directive.
 * Returns `{ filePath, enabled, isManaged }` or `null` (never throws when missing).
 */
function findVHostFile(domain) {
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!isValidDomain(cleanDomain)) {
    return null;
  }

  const activePath = path.join(NGINX_CONF_DIR, `nexus_vhost_${cleanDomain}.conf`);
  if (fs.existsSync(activePath)) {
    let isManaged = false;
    try {
      isManaged = fs.readFileSync(activePath, 'utf8').slice(0, 200).includes(SIGNATURE_HEADER);
    } catch (_) {}
    return { filePath: activePath, enabled: true, isManaged };
  }

  const disabledPath = path.join(NGINX_CONF_DIR, `nexus_vhost_${cleanDomain}.conf.disabled`);
  if (fs.existsSync(disabledPath)) {
    let isManaged = false;
    try {
      isManaged = fs.readFileSync(disabledPath, 'utf8').slice(0, 200).includes(SIGNATURE_HEADER);
    } catch (_) {}
    return { filePath: disabledPath, enabled: false, isManaged };
  }

  // Fallback scan by `# Domain:` header or `server_name` directive across NGINX_CONF_DIR
  if (!fs.existsSync(NGINX_CONF_DIR)) {
    return null;
  }

  try {
    const entries = fs.readdirSync(NGINX_CONF_DIR);
    for (const file of entries) {
      if (file.startsWith('nexus_vhost_stage_')) continue;
      if (!file.endsWith('.conf') && !file.endsWith('.conf.disabled')) continue;

      const fullPath = path.join(NGINX_CONF_DIR, file);
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) continue;
        const content = fs.readFileSync(fullPath, 'utf8');
        const isManaged = content.includes(SIGNATURE_HEADER);
        const enabled = file.endsWith('.conf');

        // Match `# Domain: <cleanDomain>` metadata comment
        const domainHeaderMatch = content.match(/^#\s*Domain:\s*(.+)$/im);
        if (domainHeaderMatch && domainHeaderMatch[1].trim().toLowerCase() === cleanDomain) {
          return { filePath: fullPath, enabled, isManaged };
        }

        // Match discrete token in any `server_name ...;` directive
        const serverNameMatches = content.matchAll(/^\s*server_name\s+([^;]+);/gm);
        for (const m of serverNameMatches) {
          const tokens = m[1].trim().split(/\s+/).map((t) => t.toLowerCase());
          if (tokens.includes(cleanDomain)) {
            return { filePath: fullPath, enabled, isManaged };
          }
        }
      } catch (_) {
        // Skip unreadable files
      }
    }
  } catch (_) {}

  return null;
}

/**
 * Non-throwing helper to check if a vHost exists for a domain
 */
function vhostExists(domain) {
  return Boolean(findVHostFile(domain));
}

/**
 * Toggle vHost state between .conf (enabled) and .conf.disabled (disabled)
 */
async function toggleVHost(domain) {
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!isValidDomain(cleanDomain)) {
    throw new Error(`Invalid domain name: "${cleanDomain}"`);
  }

  const found = findVHostFile(cleanDomain);
  if (!found) {
    throw new Error(`No vHost found for domain "${cleanDomain}"`);
  }

  const currentPath = found.filePath;
  const header = fs.readFileSync(currentPath, 'utf8').slice(0, 150);
  if (!header.includes(SIGNATURE_HEADER)) {
    throw new Error(`File ${currentPath} was not generated by NexusControl. Action aborted.`);
  }

  if (found.enabled) {
    const disabledPath = `${currentPath}.disabled`;
    fs.renameSync(currentPath, disabledPath);
    const testResult = await testNginxSyntax();
    if (!testResult.ok) {
      // Rollback
      fs.renameSync(disabledPath, currentPath);
      throw new Error(`Nginx syntax test failed after disabling: ${testResult.stderr}`);
    }
    await reloadNginx();
    return { domain: cleanDomain, enabled: false };
  } else {
    const activePath = currentPath.replace(/\.disabled$/, '');
    fs.renameSync(currentPath, activePath);
    const testResult = await testNginxSyntax();
    if (!testResult.ok) {
      // Rollback
      fs.renameSync(activePath, currentPath);
      throw new Error(`Nginx syntax test failed after enabling: ${testResult.stderr}`);
    }
    await reloadNginx();
    return { domain: cleanDomain, enabled: true };
  }
}

/**
 * Remove a managed virtual host
 */
async function deleteVHost(domain) {
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!isValidDomain(cleanDomain)) {
    throw new Error(`Invalid domain name: "${cleanDomain}"`);
  }

  const found = findVHostFile(cleanDomain);
  if (!found) {
    throw new Error(`Virtual host for domain "${cleanDomain}" does not exist.`);
  }

  const filePath = found.filePath;

  // Verify signature
  const header = fs.readFileSync(filePath, 'utf8').slice(0, 150);
  if (!header.includes(SIGNATURE_HEADER)) {
    throw new Error(`Refusing to delete unmanaged config file ${filePath}. Signature header missing.`);
  }

  // Backup file before deleting
  const backupFile = `${filePath}.rmbak`;
  fs.renameSync(filePath, backupFile);

  const testResult = await testNginxSyntax();
  if (!testResult.ok) {
    // Rollback
    fs.renameSync(backupFile, filePath);
    throw new Error(`Nginx syntax check failed upon deletion: ${testResult.stderr}`);
  }

  // Syntax ok, permanently unlink backup
  try {
    fs.unlinkSync(backupFile);
  } catch (_) {}

  await reloadNginx();
  return { success: true, domain: cleanDomain };
}

/**
 * Helper to validate a domain parameter for Nginx config lookup/edit and reject traversal payloads with 403
 */
function normalizeAndValidateConfigDomain(domain) {
  const raw = String(domain || '').trim();
  if (!raw) {
    const err = new Error('Domain name is required.');
    err.status = 400;
    throw err;
  }
  if (raw.includes('..') || raw.includes('/') || raw.includes('\\') || raw.includes('\0')) {
    const err = new Error('Forbidden: Path traversal detected in domain parameter.');
    err.status = 403;
    throw err;
  }
  const cleanDomain = raw.toLowerCase();
  if (!isValidDomain(cleanDomain)) {
    const err = new Error(`Invalid domain name format: "${cleanDomain}".`);
    err.status = 400;
    throw err;
  }
  return cleanDomain;
}

/**
 * Scan a directory for an Nginx vHost file matching `cleanDomain` via `# Domain:` header or `server_name` token
 */
function scanDirectoryForDomain(dirPath, cleanDomain, { requireConfExtension = true } = {}) {
  if (!dirPath || !fs.existsSync(dirPath)) return null;

  let entries;
  try {
    entries = fs.readdirSync(dirPath);
  } catch {
    return null;
  }

  for (const file of entries) {
    if (file.startsWith('.') || file.startsWith('nexus_vhost_stage_')) continue;
    if (file.endsWith('.bak') || file.endsWith('.rmbak')) continue;
    if (requireConfExtension && !file.endsWith('.conf') && !file.endsWith('.conf.disabled')) continue;

    const fullPath = path.join(dirPath, file);
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) continue;

      const content = fs.readFileSync(fullPath, 'utf8');
      const isManaged = content.includes(SIGNATURE_HEADER);
      const enabled = !file.endsWith('.disabled');

      const domainHeaderMatch = content.match(/^#\s*Domain:\s*(.+)$/im);
      if (domainHeaderMatch && domainHeaderMatch[1].trim().toLowerCase() === cleanDomain) {
        return { filePath: fullPath, enabled, isManaged, managed: isManaged };
      }

      const serverNameMatches = content.matchAll(/^\s*server_name\s+([^;]+);/gm);
      for (const m of serverNameMatches) {
        const tokens = m[1].trim().split(/\s+/).map((t) => t.toLowerCase());
        if (tokens.includes(cleanDomain)) {
          return { filePath: fullPath, enabled, isManaged, managed: isManaged };
        }
      }
    } catch (_) {
      // Skip unreadable entries
    }
  }

  return null;
}

/**
 * Locate the active Nginx .conf file for any domain across both NGINX_CONF_DIR (managed + brownfield)
 * and /etc/nginx/sites-enabled (Debian/Ubuntu brownfield sites).
 */
function findNginxConfigForDomain(domain) {
  const cleanDomain = normalizeAndValidateConfigDomain(domain);
  const confDir = getActiveNginxConfDir();
  const sitesEnabledDir = getActiveSitesEnabledDir();

  // 1. Canonical NexusControl-managed active / disabled paths
  const activePath = path.join(confDir, `nexus_vhost_${cleanDomain}.conf`);
  if (fs.existsSync(activePath)) {
    let isManaged = false;
    try {
      isManaged = fs.readFileSync(activePath, 'utf8').slice(0, 200).includes(SIGNATURE_HEADER);
    } catch (_) {}
    const safePath = assertSafeNginxConfigPath(activePath);
    return { domain: cleanDomain, filePath: safePath, enabled: true, isManaged, managed: isManaged };
  }

  const disabledPath = path.join(confDir, `nexus_vhost_${cleanDomain}.conf.disabled`);
  if (fs.existsSync(disabledPath)) {
    let isManaged = false;
    try {
      isManaged = fs.readFileSync(disabledPath, 'utf8').slice(0, 200).includes(SIGNATURE_HEADER);
    } catch (_) {}
    const safePath = assertSafeNginxConfigPath(disabledPath);
    return { domain: cleanDomain, filePath: safePath, enabled: false, isManaged, managed: isManaged };
  }

  // 2. Scan conf.d for brownfield or custom-named vHosts
  const fromConfD = scanDirectoryForDomain(confDir, cleanDomain, { requireConfExtension: true });
  if (fromConfD) {
    const safePath = assertSafeNginxConfigPath(fromConfD.filePath);
    return { domain: cleanDomain, ...fromConfD, filePath: safePath };
  }

  // 3. Scan sites-enabled for Debian/Ubuntu brownfield vHosts (often without .conf extension)
  const fromSitesEnabled = scanDirectoryForDomain(sitesEnabledDir, cleanDomain, { requireConfExtension: false });
  if (fromSitesEnabled) {
    const safePath = assertSafeNginxConfigPath(fromSitesEnabled.filePath);
    return { domain: cleanDomain, ...fromSitesEnabled, filePath: safePath };
  }

  return null;
}

/**
 * Read active Nginx .conf content for any managed or brownfield domain
 */
function readNginxConfigForDomain(domain) {
  const found = findNginxConfigForDomain(domain);
  if (!found) {
    const cleanDomain = String(domain || '').trim().toLowerCase();
    const err = new Error(`No active Nginx configuration file found for domain "${cleanDomain}".`);
    err.status = 404;
    throw err;
  }

  const safePath = assertSafeNginxConfigPath(found.filePath);
  const content = fs.readFileSync(safePath, 'utf8');
  return {
    domain: found.domain,
    filePath: safePath,
    content,
    managed: found.managed,
    isManaged: found.isManaged,
    enabled: found.enabled
  };
}

/**
 * Save raw Nginx .conf edits with pre-change .bak backup, `nginx -t` validation,
 * automatic rollback on syntax failure, and graceful Nginx reload on success.
 */
async function saveNginxConfigForDomain(domain, newContent) {
  const found = findNginxConfigForDomain(domain);
  if (!found) {
    const cleanDomain = String(domain || '').trim().toLowerCase();
    const err = new Error(`No active Nginx configuration file found for domain "${cleanDomain}".`);
    err.status = 404;
    throw err;
  }

  if (typeof newContent !== 'string' || !newContent.trim()) {
    const err = new Error('Nginx configuration content cannot be empty.');
    err.status = 400;
    throw err;
  }

  const safePath = assertSafeNginxConfigPath(found.filePath);
  const originalContent = fs.readFileSync(safePath, 'utf8');

  // Create pre-change .bak backup outside Nginx include directories so `nginx -t` never parses the backup
  const safeBackupName = `${path.basename(safePath)}.${Date.now()}.bak`;
  const backupPath = path.join(os.tmpdir(), `nexus_nginx_${safeBackupName}`);
  fs.writeFileSync(backupPath, originalContent, 'utf8');

  try {
    // Write updated config to target file
    fs.writeFileSync(safePath, newContent, 'utf8');

    // Validate syntax via `nginx -t`
    const testResult = await module.exports.testNginxSyntax();
    if (!testResult.ok) {
      // Automatic rollback from backup
      const backupContent = fs.readFileSync(backupPath, 'utf8');
      fs.writeFileSync(safePath, backupContent, 'utf8');

      const err = new Error(`Nginx syntax validation failed (rolled back):\n${testResult.stderr || 'Unknown syntax error'}`);
      err.status = 400;
      err.nginxStderr = testResult.stderr || 'Nginx syntax validation failed';
      err.rolledBack = true;
      throw err;
    }

    // Syntax passed -> reload Nginx
    try {
      await module.exports.reloadNginx();
    } catch (reloadErr) {
      // Rollback if reload fails unexpectedly
      const backupContent = fs.readFileSync(backupPath, 'utf8');
      fs.writeFileSync(safePath, backupContent, 'utf8');
      reloadErr.rolledBack = true;
      throw reloadErr;
    }

    return {
      success: true,
      domain: found.domain,
      filePath: safePath,
      managed: found.managed,
      isManaged: found.isManaged,
      enabled: found.enabled,
      content: newContent
    };
  } finally {
    try {
      if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
    } catch (_) {}
  }
}

/**
 * Read raw config content of a managed virtual host
 */
function getVHostConfig(domain) {
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!isValidDomain(cleanDomain)) {
    throw new Error(`Invalid domain name: "${cleanDomain}"`);
  }

  const found = findVHostFile(cleanDomain);
  if (!found) {
    throw new Error(`Virtual host for domain "${cleanDomain}" does not exist.`);
  }

  const content = fs.readFileSync(found.filePath, 'utf8');
  return {
    domain: cleanDomain,
    enabled: found.enabled,
    filePath: found.filePath,
    managed: found.isManaged,
    isManaged: found.isManaged,
    content
  };
}

/**
 * Parse metadata comments from a vHost configuration file
 */
function parseVHostMetadata(filePath, content) {
  const filename = path.basename(filePath);
  const isEnabled = filename.endsWith('.conf');
  
  // Extract domain from filename or header
  let domain = filename.replace(/^nexus_vhost_/, '').replace(/\.conf(\.disabled)?$/, '');
  
  const lines = content.split('\n').slice(0, 20);
  let type = 'proxy';
  let target = '';
  let bodySize = '0';
  let webSocket = true;
  let sse = true;
  let ssl = false;
  let appTemplate = null;
  let createdAt = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('# Domain:')) {
      domain = trimmed.replace('# Domain:', '').trim();
    } else if (trimmed.startsWith('# Type:')) {
      type = trimmed.replace('# Type:', '').trim();
    } else if (trimmed.startsWith('# Target:')) {
      target = trimmed.replace('# Target:', '').trim();
    } else if (trimmed.startsWith('# BodySize:')) {
      bodySize = trimmed.replace('# BodySize:', '').trim();
    } else if (trimmed.startsWith('# WebSocket:')) {
      webSocket = trimmed.replace('# WebSocket:', '').trim() === 'true';
    } else if (trimmed.startsWith('# SSE:')) {
      sse = trimmed.replace('# SSE:', '').trim() === 'true';
    } else if (trimmed.startsWith('# SSL:')) {
      ssl = trimmed.replace('# SSL:', '').trim() === 'true';
    } else if (trimmed.startsWith('# AppTemplate:')) {
      appTemplate = trimmed.replace('# AppTemplate:', '').trim() || null;
    } else if (trimmed.startsWith('# GeneratedAt:')) {
      createdAt = trimmed.replace('# GeneratedAt:', '').trim();
    }
  }

  // Fallback parsing if metadata header was lost
  if (!target) {
    const proxyMatch = content.match(/proxy_pass\s+([^;]+);/);
    if (proxyMatch) {
      type = 'proxy';
      target = proxyMatch[1].trim();
    }
    const rootMatch = content.match(/root\s+([^;]+);/);
    if (rootMatch && !target) {
      type = 'static';
      target = rootMatch[1].trim();
    }
    const returnMatch = content.match(/return\s+(301|302)\s+([^;]+);/);
    if (returnMatch && !target) {
      type = 'redirect';
      target = returnMatch[2].replace(/\$request_uri/g, '').trim();
    }
  }

  // Check if SSL is enabled in config
  const hasSslInConfig = ssl || content.includes('listen 443 ssl') || content.includes('ssl_certificate');

  return {
    domain,
    enabled: isEnabled,
    type,
    target,
    bodySize,
    clientMaxBodySize: bodySize,
    webSocket,
    supportWebSocket: webSocket,
    sse,
    supportSse: sse,
    appTemplate,
    hasSslInConfig,
    ssl: hasSslInConfig,
    createdAt,
    filename
  };
}

/**
 * Read and parse X509 certificates to return active SSL metadata
 */
function checkCertificates() {
  const certMap = {};
  const letsEncryptDir = '/etc/letsencrypt/live';

  if (!fs.existsSync(letsEncryptDir)) {
    return certMap;
  }

  try {
    const entries = fs.readdirSync(letsEncryptDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() || entry.isSymbolicLink()) {
        const certName = entry.name;
        const certPath = path.join(letsEncryptDir, certName, 'fullchain.pem');
        if (fs.existsSync(certPath)) {
          try {
            const certData = fs.readFileSync(certPath);
            const x509 = new crypto.X509Certificate(certData);
            
            const validTo = new Date(x509.validTo);
            const now = new Date();
            const daysRemaining = Math.max(0, Math.ceil((validTo.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
            const isExpired = daysRemaining <= 0;

            // Extract SAN (Subject Alternative Names)
            const domains = [];
            if (x509.subject) {
              const cnMatch = x509.subject.match(/CN=([^/\n]+)/);
              if (cnMatch) domains.push(cnMatch[1]);
            }
            if (x509.subjectAltName) {
              const sans = x509.subjectAltName.split(',').map(s => s.trim().replace(/^DNS:/, ''));
              for (const san of sans) {
                if (san && !domains.includes(san)) domains.push(san);
              }
            }

            const certInfo = {
              certName,
              domains,
              validFrom: x509.validFrom,
              validTo: x509.validTo,
              daysRemaining,
              isExpired,
              certPath
            };

            for (const d of domains) {
              certMap[d.toLowerCase()] = certInfo;
            }
            certMap[certName.toLowerCase()] = certInfo;
          } catch (err) {
            // Ignore single corrupt certificate
          }
        }
      }
    }
  } catch (err) {
    console.error('[vHostEngine] Error scanning certificates:', err.message);
  }

  return certMap;
}

/**
 * List all managed virtual hosts with status and SSL metadata
 */
function listVHosts() {
  if (!fs.existsSync(NGINX_CONF_DIR)) {
    return [];
  }

  const certMap = checkCertificates();
  const vhosts = [];

  try {
    const files = fs.readdirSync(NGINX_CONF_DIR);

    for (const file of files) {
      if (!file.startsWith('nexus_vhost_')) continue;
      if (!file.endsWith('.conf') && !file.endsWith('.conf.disabled')) continue;

      const fullPath = path.join(NGINX_CONF_DIR, file);
      try {
        const content = fs.readFileSync(fullPath, 'utf8');
        // Must contain signature header
        if (!content.includes(SIGNATURE_HEADER)) {
          continue;
        }

        const meta = parseVHostMetadata(fullPath, content);
        const sslInfo = certMap[meta.domain.toLowerCase()] || null;

        vhosts.push({
          ...meta,
          ssl: sslInfo ? {
            hasCertificate: true,
            daysRemaining: sslInfo.daysRemaining,
            validTo: sslInfo.validTo,
            isExpired: sslInfo.isExpired,
            domains: sslInfo.domains
          } : {
            hasCertificate: false,
            daysRemaining: 0,
            validTo: null,
            isExpired: false,
            domains: []
          }
        });
      } catch (err) {
        console.error(`[vHostEngine] Error reading vHost file ${file}:`, err.message);
      }
    }
  } catch (err) {
    console.error('[vHostEngine] Error listing vhosts directory:', err.message);
  }

  return vhosts.sort((a, b) => a.domain.localeCompare(b.domain));
}

/**
 * Preflight DNS A-record verification using dynamic IPv4 detection
 */
async function verifyDnsRecord(domain) {
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!isValidDomain(cleanDomain)) {
    return { valid: false, error: 'Invalid domain syntax' };
  }

  const expectedIp = await module.exports.getServerPublicIpv4();

  try {
    const addresses = await dns.resolve4(cleanDomain);
    if (!expectedIp) {
      return {
        domain: cleanDomain,
        resolved: true,
        addresses,
        expectedIp: null,
        matches: false,
        warning: `Domain DNS resolves to [${addresses.join(', ')}], but the server's public IPv4 could not be determined automatically. Set SERVER_PUBLIC_IP if needed.`
      };
    }

    const matches = addresses.includes(expectedIp);
    return {
      domain: cleanDomain,
      resolved: true,
      addresses,
      expectedIp,
      matches,
      warning: matches ? null : `Domain DNS resolves to [${addresses.join(', ')}], which does not match server IP ${expectedIp}. Let's Encrypt challenge may fail.`
    };
  } catch (err) {
    return {
      domain: cleanDomain,
      resolved: false,
      addresses: [],
      expectedIp,
      matches: false,
      warning: `DNS lookup failed (${err.code || err.message}). Domain does not appear to be pointing to this server yet.`
    };
  }
}

/**
 * Automated Certbot SSL Engine
 */
async function issueSslCertificate(domain, email, options = {}) {
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!isValidDomain(cleanDomain)) {
    throw new Error(`Invalid domain name: "${cleanDomain}"`);
  }

  const cleanEmail = String(email || '').trim();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error(`A valid administrator email is required for Let's Encrypt registration.`);
  }

  // Pre-flight DNS check
  const dnsCheck = await verifyDnsRecord(cleanDomain);
  if (!dnsCheck.matches && !options.force) {
    const err = new Error(dnsCheck.warning || `DNS A record for ${cleanDomain} does not point to ${dnsCheck.expectedIp || 'this server'}`);
    err.dnsCheck = dnsCheck;
    err.isDnsWarning = true;
    throw err;
  }

  // Execute certbot --nginx -d <domain> --non-interactive --agree-tos -m <email> --redirect
  const certbotArgs = [
    '--nginx',
    '-d', cleanDomain,
    '--non-interactive',
    '--agree-tos',
    '-m', cleanEmail,
    '--redirect'
  ];

  try {
    const { stdout, stderr } = await execFileAsync('certbot', certbotArgs, { timeout: 90000 });
    
    // Reload Nginx to ensure the new certificate is served
    await reloadNginx();

    return {
      success: true,
      domain: cleanDomain,
      output: stdout,
      message: `SSL certificate issued and activated successfully for ${cleanDomain}`
    };
  } catch (err) {
    const errorDetails = err.stderr || err.stdout || err.message;
    throw new Error(`Certbot issuance failed for ${cleanDomain}:\n${errorDetails}`);
  }
}

/**
 * Enable SSL for an existing vHost
 */
async function enableSsl(domain, options = {}) {
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!isValidDomain(cleanDomain)) {
    throw new Error(`Invalid domain name: "${cleanDomain}"`);
  }

  const vhost = getVHostConfig(cleanDomain);
  const meta = parseVHostMetadata(vhost.filePath, vhost.content);

  const certPath = options.certPath || `/etc/letsencrypt/live/${cleanDomain}/fullchain.pem`;
  const keyPath = options.keyPath || `/etc/letsencrypt/live/${cleanDomain}/privkey.pem`;

  return createOrUpdateVHost(cleanDomain, {
    ...meta,
    ssl: true,
    certPath,
    keyPath
  });
}

/**
 * Revert an existing vHost to HTTP-only
 */
async function disableSsl(domain) {
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!isValidDomain(cleanDomain)) {
    throw new Error(`Invalid domain name: "${cleanDomain}"`);
  }

  const vhost = getVHostConfig(cleanDomain);
  const meta = parseVHostMetadata(vhost.filePath, vhost.content);

  return createOrUpdateVHost(cleanDomain, {
    ...meta,
    ssl: false
  });
}

module.exports = {
  isValidDomain,
  isValidIpv4,
  getServerPublicIpv4,
  clearPublicIpCache,
  detectIpSpecificNginxListen,
  renderVHostTemplate,
  findVHostFile,
  findNginxConfigForDomain,
  readNginxConfigForDomain,
  saveNginxConfigForDomain,
  assertSafeNginxConfigPath,
  vhostExists,
  createOrUpdateVHost,
  createVHost: createOrUpdateVHost,
  toggleVHost,
  deleteVHost,
  getVHostConfig,
  listVHosts,
  checkCertificates,
  verifyDnsRecord,
  issueSslCertificate,
  enableSsl,
  disableSsl,
  testNginxSyntax,
  reloadNginx,
  SIGNATURE_HEADER,
  NGINX_CONF_DIR,
  TMP_STAGE_FILE,
  DOMAIN_REGEX
};
