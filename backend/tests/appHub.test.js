const request = require('supertest');
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const { app } = require('../server');
const appHubEngine = require('../appHubEngine');
const vhostEngine = require('../vhostEngine');
const sslEngine = require('../sslEngine');
const portInspector = require('../portInspector');
const dbModule = require('../db');

describe('Web Apps Hub (1-Click Installer) Test Suite', () => {
  const authHeader = { Authorization: 'Bearer test-token' };

  describe('App Catalog Definitions', () => {
    test('getCatalog returns array of supported applications', () => {
      const catalog = appHubEngine.getCatalog();
      expect(Array.isArray(catalog)).toBe(true);
      expect(catalog.length).toBeGreaterThanOrEqual(4);

      const appIds = catalog.map(a => a.id);
      expect(appIds).toContain('wordpress');
      expect(appIds).toContain('ghost');
      expect(appIds).toContain('uptime-kuma');
      expect(appIds).toContain('nextcloud');
    });

    test('Each catalog entry has required enterprise metadata', () => {
      const catalog = appHubEngine.getCatalog();
      for (const item of catalog) {
        expect(item).toHaveProperty('id');
        expect(item).toHaveProperty('name');
        expect(item).toHaveProperty('description');
        expect(item).toHaveProperty('category');
        expect(item).toHaveProperty('requiredDb');
        expect(['mysql', 'postgres', 'none']).toContain(item.requiredDb);
        expect(typeof item.defaultPort).toBe('number');
      }
    });

    test('getCatalogApp retrieves app or returns null', () => {
      const wp = appHubEngine.getCatalogApp('wordpress');
      expect(wp).toBeTruthy();
      expect(wp.name).toBe('WordPress');
      expect(wp.requiredDb).toBe('mysql');

      const nonExistent = appHubEngine.getCatalogApp('non-existent-app-999');
      expect(nonExistent).toBeNull();
    });
  });

  describe('Provisioning Pipeline Validation & Guardrails', () => {
    test('installApp strictly rejects empty appId or domain', async () => {
      await expect(appHubEngine.installApp({ appId: '', domain: 'test.com' }))
        .rejects.toThrow('Application ID is required');

      await expect(appHubEngine.installApp({ appId: 'wordpress', domain: '' }))
        .rejects.toThrow('Invalid or malformed domain');
    });

    test('installApp strictly rejects unsupported appId', async () => {
      await expect(appHubEngine.installApp({ appId: 'invalid-app-xyz', domain: 'test.example.com' }))
        .rejects.toThrow('Unsupported application ID');
    });

    test('installApp strictly rejects shell injection in domain name', async () => {
      await expect(appHubEngine.installApp({ appId: 'wordpress', domain: 'example.com; rm -rf /' }))
        .rejects.toThrow('Invalid or malformed domain');
    });

    test('uninstallApp strictly rejects empty id', async () => {
      await expect(appHubEngine.uninstallApp(''))
        .rejects.toThrow('Installed app ID or domain is required');
    });

    test('uninstallApp throws for nonexistent app', async () => {
      await expect(appHubEngine.uninstallApp('nonexistent-app-id-12345'))
        .rejects.toThrow('was not found in installed apps');
    });
  });

  describe('App Hub REST API Endpoints', () => {
    test('GET /api/apphub/catalog returns 200 with catalog array', async () => {
      const res = await request(app)
        .get('/api/apphub/catalog')
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.some(a => a.id === 'wordpress')).toBe(true);
      expect(res.body.some(a => a.id === 'uptime-kuma')).toBe(true);
    });

    test('GET /api/apphub/installed returns 200 with installed array', async () => {
      const res = await request(app)
        .get('/api/apphub/installed')
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    test('POST /api/apphub/install validates required fields', async () => {
      const res = await request(app)
        .post('/api/apphub/install')
        .set(authHeader)
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/required/i);
    });

    test('DELETE /api/apphub/installed/:id returns 400 for nonexistent id', async () => {
      const res = await request(app)
        .delete('/api/apphub/installed/nonexistent-uuid-999')
        .set(authHeader);

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/not found/i);
    });
  });

  describe('Provisioning Regression Suite (v1.15.2)', () => {
    const createdDomains = [];

    afterEach(() => {
      jest.restoreAllMocks();
      for (const d of createdDomains.splice(0)) {
        try {
          dbModule.db.prepare('DELETE FROM installed_apps WHERE domain = ?').run(d);
        } catch (_) {}
        try {
          const dir = path.join(appHubEngine.APPDATA_BASE_DIR, d);
          if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
        } catch (_) {}
      }
    });

    test('Deploying a fresh app with enableSSL: false succeeds without "Virtual host ... does not exist" and never invokes sslEngine', async () => {
      const domain = 'fresh-http-v1152.example.com';
      createdDomains.push(domain);

      jest.spyOn(vhostEngine, 'findVHostFile').mockReturnValue(null);
      const createVhostSpy = jest.spyOn(vhostEngine, 'createOrUpdateVHost').mockResolvedValue({
        success: true,
        domain,
        targetFile: `/etc/nginx/conf.d/nexus_vhost_${domain}.conf`
      });
      jest.spyOn(portInspector, 'findNextAvailablePort').mockResolvedValue(9123);
      jest.spyOn(appHubEngine, 'monitorAppReadiness').mockResolvedValue({ status: 'running' });
      const execSpy = jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        callback(null, 'abcdef1234567890abcdef1234567890\n', '');
      });
      const sslStatusSpy = jest.spyOn(sslEngine, 'checkCertbotStatus');
      const sslProvisionSpy = jest.spyOn(sslEngine, 'provisionCert');

      const result = await appHubEngine.installApp({
        appId: 'uptime-kuma',
        domain,
        enableSSL: false
      });

      expect(result.success).toBe(true);
      expect(result.status).toBe('booting');
      expect(result.domain).toBe(domain);
      expect(result.url).toBe(`http://${domain}`);
      expect(result.ssl).toBeNull();
      expect(createVhostSpy).toHaveBeenCalledTimes(1);
      expect(createVhostSpy).toHaveBeenCalledWith(domain, expect.objectContaining({
        type: 'proxy',
        target: 'http://127.0.0.1:9123',
        clientMaxBodySize: '512M',
        proxyReadTimeout: '300s'
      }));
      expect(execSpy).toHaveBeenCalledWith('docker', expect.arrayContaining(['run', '-d']), expect.any(Object), expect.any(Function));
      expect(sslStatusSpy).not.toHaveBeenCalled();
      expect(sslProvisionSpy).not.toHaveBeenCalled();
    });

    test('Deploying a fresh app with enableSSL: true creates vHost first, then provisions SSL', async () => {
      const domain = 'fresh-https-v1152.example.com';
      createdDomains.push(domain);
      const callOrder = [];

      jest.spyOn(vhostEngine, 'findVHostFile').mockReturnValue(null);
      jest.spyOn(vhostEngine, 'createOrUpdateVHost').mockImplementation(async () => {
        callOrder.push('createVHost');
        return { success: true, domain };
      });
      jest.spyOn(portInspector, 'findNextAvailablePort').mockResolvedValue(9124);
      jest.spyOn(appHubEngine, 'monitorAppReadiness').mockResolvedValue({ status: 'running' });
      jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        callOrder.push('dockerRun');
        callback(null, '11223344556677889900aabbccddeeff\n', '');
      });
      jest.spyOn(sslEngine, 'checkCertbotStatus').mockResolvedValue({ isInstalled: true });
      const sslProvisionSpy = jest.spyOn(sslEngine, 'provisionCert').mockImplementation(async () => {
        callOrder.push('provisionCert');
        return { success: true, domain };
      });

      const result = await appHubEngine.installApp({
        appId: 'uptime-kuma',
        domain,
        adminEmail: 'ops@example.com',
        enableSSL: true
      });

      expect(result.success).toBe(true);
      expect(result.url).toBe(`https://${domain}`);
      expect(sslProvisionSpy).toHaveBeenCalledWith(domain, 'ops@example.com');
      expect(callOrder).toEqual(['dockerRun', 'createVHost', 'provisionCert']);
    });

    test('Rollback safety: if Docker fails before vHost creation, rollback cleans zombie container via docker rm -f and surfaces true error', async () => {
      const domain = 'rollback-test-v1152.example.com';
      createdDomains.push(domain);
      const dockerCalls = [];

      jest.spyOn(vhostEngine, 'findVHostFile').mockReturnValue(null);
      const deleteVhostSpy = jest.spyOn(vhostEngine, 'deleteVHost');
      jest.spyOn(portInspector, 'findNextAvailablePort').mockResolvedValue(9125);
      jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        if (cmd === 'docker') {
          dockerCalls.push(args);
          if (args[0] === 'run') {
            return callback(new Error('Docker daemon image pull timeout'));
          }
          if (args[0] === 'rm') {
            return callback(null, '', '');
          }
        }
        callback(null, '', '');
      });

      await expect(appHubEngine.installApp({
        appId: 'uptime-kuma',
        domain,
        enableSSL: false
      })).rejects.toThrow('App installation failed: Docker daemon image pull timeout');

      // vHost was never created, so deleteVHost should never have been called
      expect(deleteVhostSpy).not.toHaveBeenCalled();
      // Zombie container cleanup MUST run docker rm -f <containerName>
      expect(dockerCalls.some((a) => a[0] === 'rm' && a[1] === '-f' && a[2].startsWith('nexus_app_uptime-kuma_'))).toBe(true);
      // App data dir created in Step 3 should have been cleaned up by rollback
      expect(fs.existsSync(path.join(appHubEngine.APPDATA_BASE_DIR, domain))).toBe(false);
    });

    test('Rejects cleanly when domain already exists in Nginx virtual hosts', async () => {
      const domain = 'existing-vhost-v1152.example.com';
      jest.spyOn(vhostEngine, 'findVHostFile').mockReturnValue({
        filePath: `/etc/nginx/conf.d/nexus_vhost_${domain}.conf`,
        enabled: true,
        isManaged: true
      });

      await expect(appHubEngine.installApp({
        appId: 'uptime-kuma',
        domain,
        enableSSL: false
      })).rejects.toThrow(`Domain "${domain}" is already configured in Nginx virtual hosts.`);
    });

    test('vhostEngine.findVHostFile locates a vHost by server_name even with a non-default filename', () => {
      const customDomain = 'custom-filename-v1152.example.com';
      const customConfPath = path.join(vhostEngine.NGINX_CONF_DIR, 'custom_v1152_lookup_test.conf');

      if (!fs.existsSync(vhostEngine.NGINX_CONF_DIR)) {
        fs.mkdirSync(vhostEngine.NGINX_CONF_DIR, { recursive: true });
      }
      fs.writeFileSync(
        customConfPath,
        `${vhostEngine.SIGNATURE_HEADER}\nserver {\n  listen 80;\n  server_name ${customDomain} www.${customDomain};\n}\n`,
        'utf8'
      );

      try {
        const found = vhostEngine.findVHostFile(customDomain);
        expect(found).not.toBeNull();
        expect(found.filePath).toBe(customConfPath);
        expect(found.enabled).toBe(true);
        expect(found.isManaged).toBe(true);

        // Must NOT falsely match a subdomain prefix
        expect(vhostEngine.findVHostFile('other.example.com')).toBeNull();
      } finally {
        if (fs.existsSync(customConfPath)) fs.unlinkSync(customConfPath);
      }
    });
  });

  describe('Production Hardening Suite (v1.15.3)', () => {
    const cleanupIds = [];

    afterEach(() => {
      jest.restoreAllMocks();
      for (const id of cleanupIds.splice(0)) {
        appHubEngine.cancelAppReadinessMonitor(id);
        try {
          dbModule.db.prepare('DELETE FROM installed_apps WHERE id = ?').run(id);
        } catch (_) {}
      }
    });

    test('ensureDockerHostDbConnectivity configures UFW docker0 rule and passes TCP readiness probe', async () => {
      const ufwCalls = [];
      jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        if (cmd === 'docker' && args[0] === 'network') {
          return callback(null, '172.18.0.1 172.18.0.0/16\n', '');
        }
        if (cmd === 'ufw' && args[0] === 'status') {
          return callback(null, 'Status: active\nTo Action From\n22/tcp ALLOW Anywhere\n', '');
        }
        if (cmd === 'ufw' && args[0] === 'allow') {
          ufwCalls.push(args);
          return callback(null, 'Rule added\n', '');
        }
        if (cmd === 'ss') {
          return callback(null, 'LISTEN 0 80 0.0.0.0:3306 0.0.0.0:*\n', '');
        }
        return callback(new Error(`Unexpected command ${cmd}`));
      });

      const probeSpy = jest.spyOn(appHubEngine, 'probeTcpPort').mockResolvedValue(true);

      const res = await appHubEngine.ensureDockerHostDbConnectivity('mysql');
      expect(res.ok).toBe(true);
      expect(res.gatewayIp).toBe('172.18.0.1');
      expect(res.port).toBe(3306);
      expect(res.firewall.firewall).toBe('ufw');
      expect(res.firewall.ruleAdded).toBe(true);
      expect(ufwCalls).toContainEqual(['allow', 'in', 'on', 'docker0', 'to', 'any', 'port', '3306', 'proto', 'tcp']);
      expect(probeSpy).toHaveBeenCalledWith('172.18.0.1', 3306, 3000);
    });

    test('ensureDockerHostDbConnectivity fails fast when TCP readiness probe fails', async () => {
      jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        if (cmd === 'docker' && args[0] === 'network') {
          return callback(null, '172.17.0.1 172.17.0.0/16\n', '');
        }
        if (cmd === 'ufw') {
          return callback(null, 'Status: inactive\n', '');
        }
        if (cmd === 'firewall-cmd') {
          return callback(new Error('not installed'));
        }
        if (cmd === 'ss') {
          return callback(null, 'LISTEN 0 80 0.0.0.0:3306 0.0.0.0:*\n', '');
        }
        return callback(null, '', '');
      });

      jest.spyOn(appHubEngine, 'probeTcpPort').mockResolvedValue(false);

      await expect(appHubEngine.ensureDockerHostDbConnectivity('mysql'))
        .rejects.toThrow('Database (mysql) is not reachable on Docker bridge 172.17.0.1:3306');
    });

    test('monitorAppReadiness transitions booting -> running on HTTP 302/200', async () => {
      const appId = `app_ready_${Date.now()}`;
      cleanupIds.push(appId);
      const now = Date.now();

      dbModule.db.prepare(`
        INSERT INTO installed_apps (
          id, app_id, app_name, domain, container_id, container_name,
          host_port, internal_port, db_type, status, created_at, updated_at
        ) VALUES (?, 'nextcloud', 'Nextcloud', 'nc-ready.example.com', 'cid123', 'nexus_app_nc_1', 9130, 80, 'mysql', 'booting', ?, ?)
      `).run(appId, now, now);

      jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        if (cmd === 'docker' && args[0] === 'inspect') {
          return callback(null, 'running\n', '');
        }
        return callback(null, '', '');
      });

      let attempt = 0;
      jest.spyOn(appHubEngine, 'probeHttpReadiness').mockImplementation(async () => {
        attempt++;
        if (attempt === 1) return { ready: false, error: 'ECONNREFUSED' };
        return { ready: true, statusCode: 302 };
      });

      const outcome = await appHubEngine.monitorAppReadiness(appId, 'nexus_app_nc_1', 9130, {
        pollIntervalMs: 10,
        maxDurationMs: 2000
      });

      expect(outcome.status).toBe('running');
      expect(outcome.statusCode).toBe(302);
      const row = dbModule.db.prepare('SELECT status, health_detail FROM installed_apps WHERE id = ?').get(appId);
      expect(row.status).toBe('running');
      expect(row.health_detail).toBeNull();
    });

    test('monitorAppReadiness transitions booting -> unhealthy on container exit and stores container logs', async () => {
      const appId = `app_crash_${Date.now()}`;
      cleanupIds.push(appId);
      const now = Date.now();

      dbModule.db.prepare(`
        INSERT INTO installed_apps (
          id, app_id, app_name, domain, container_id, container_name,
          host_port, internal_port, db_type, status, created_at, updated_at
        ) VALUES (?, 'nextcloud', 'Nextcloud', 'nc-crash.example.com', 'cid999', 'nexus_app_nc_crash', 9131, 80, 'mysql', 'booting', ?, ?)
      `).run(appId, now, now);

      jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        if (cmd === 'docker' && args[0] === 'inspect') {
          return callback(null, 'exited\n', '');
        }
        if (cmd === 'docker' && args[0] === 'logs') {
          return callback(null, '', 'ERROR: Can not connect to MySQL server on 172.17.0.1\n');
        }
        return callback(null, '', '');
      });

      const outcome = await appHubEngine.monitorAppReadiness(appId, 'nexus_app_nc_crash', 9131, {
        pollIntervalMs: 10,
        maxDurationMs: 2000
      });

      expect(outcome.status).toBe('unhealthy');
      expect(outcome.logs).toContain('Can not connect to MySQL server');

      const row = dbModule.db.prepare('SELECT status, health_detail, last_error FROM installed_apps WHERE id = ?').get(appId);
      expect(row.status).toBe('unhealthy');
      expect(row.health_detail).toContain('Container exited during initialization');
      expect(row.last_error).toContain('Can not connect to MySQL server');
    });

    test('vhostEngine.renderVHostTemplate renders app-grade proxy timeouts and 10G upload size for Nextcloud', () => {
      const ncConf = vhostEngine.renderVHostTemplate('cloud.example.com', {
        type: 'proxy',
        target: 'http://127.0.0.1:9100',
        appTemplate: 'nextcloud'
      });

      expect(ncConf).toContain('client_max_body_size 10G;');
      expect(ncConf).toContain('proxy_connect_timeout 60s;');
      expect(ncConf).toContain('proxy_send_timeout 300s;');
      expect(ncConf).toContain('proxy_read_timeout 300s;');
      expect(ncConf).toContain('proxy_request_buffering off;');
      expect(ncConf).toContain('proxy_http_version 1.1;');
      expect(ncConf).toContain('proxy_set_header Upgrade $http_upgrade;');
      expect(ncConf).toContain('proxy_set_header Connection "upgrade";');

      const wpConf = vhostEngine.renderVHostTemplate('blog.example.com', {
        type: 'proxy',
        target: 'http://127.0.0.1:9101',
        appTemplate: 'wordpress'
      });
      expect(wpConf).toContain('client_max_body_size 512M;');
      expect(wpConf).toContain('proxy_read_timeout 300s;');
    });

    test('GET /api/apps/:id/logs returns container logs and 404 for unknown app', async () => {
      const appId = `app_logs_${Date.now()}`;
      cleanupIds.push(appId);
      const now = Date.now();

      dbModule.db.prepare(`
        INSERT INTO installed_apps (
          id, app_id, app_name, domain, container_id, container_name,
          host_port, internal_port, db_type, status, created_at, updated_at
        ) VALUES (?, 'uptime-kuma', 'Uptime Kuma', 'kuma-logs.example.com', 'cid555', 'nexus_app_kuma_logs', 9132, 3001, 'none', 'running', ?, ?)
      `).run(appId, now, now);

      jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        if (cmd === 'docker' && args[0] === 'logs') {
          return callback(null, 'Welcome to Uptime Kuma\nListening on port 3001\n', '');
        }
        return callback(null, '', '');
      });

      const okRes = await request(app)
        .get(`/api/apps/${appId}/logs?tail=50`)
        .set(authHeader);

      expect(okRes.status).toBe(200);
      expect(okRes.body.logs).toContain('Listening on port 3001');
      expect(okRes.body.domain).toBe('kuma-logs.example.com');

      const notFoundRes = await request(app)
        .get('/api/apps/nonexistent-app-id-xyz/logs')
        .set(authHeader);

      expect(notFoundRes.status).toBe(404);
    });

    test('ensureDockerHostDbConnectivity detects custom MariaDB port (3307) and uses it consistently', async () => {
      const originalMysqlPort = process.env.MYSQL_PORT;
      delete process.env.MYSQL_PORT;

      const ufwCalls = [];
      jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        if (cmd === 'mariadb') {
          return callback(null, 'port\t3307\nskip_networking\tOFF\n', '');
        }
        if (cmd === 'docker' && args[0] === 'network') {
          return callback(null, '172.17.0.1 172.17.0.0/16\n', '');
        }
        if (cmd === 'ufw' && args[0] === 'status') {
          return callback(null, 'Status: active\n22/tcp ALLOW Anywhere\n', '');
        }
        if (cmd === 'ufw' && args[0] === 'allow') {
          ufwCalls.push(args);
          return callback(null, 'Rule added\n', '');
        }
        if (cmd === 'ss') {
          return callback(null, 'LISTEN 0 80 0.0.0.0:3307 0.0.0.0:*\n', '');
        }
        return callback(null, '', '');
      });

      const probeSpy = jest.spyOn(appHubEngine, 'probeTcpPort').mockResolvedValue(true);

      try {
        const res = await appHubEngine.ensureDockerHostDbConnectivity('mysql');
        expect(res.ok).toBe(true);
        expect(res.port).toBe(3307);
        expect(res.gatewayIp).toBe('172.17.0.1');
        expect(ufwCalls).toContainEqual(['allow', 'in', 'on', 'docker0', 'to', 'any', 'port', '3307', 'proto', 'tcp']);
        expect(probeSpy).toHaveBeenCalledWith('172.17.0.1', 3307, 3000);
      } finally {
        if (originalMysqlPort !== undefined) {
          process.env.MYSQL_PORT = originalMysqlPort;
        }
      }
    });

    test('ensureDockerHostDbConnectivity rejects skip_networking = ON with a clear diagnostic error', async () => {
      jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        if (cmd === 'mariadb') {
          return callback(null, 'port\t3306\nskip_networking\tON\n', '');
        }
        return callback(null, '', '');
      });

      const probeSpy = jest.spyOn(appHubEngine, 'probeTcpPort');

      await expect(appHubEngine.ensureDockerHostDbConnectivity('mysql'))
        .rejects.toThrow(/skip-networking=ON/i);

      expect(probeSpy).not.toHaveBeenCalled();
    });
  });
});
