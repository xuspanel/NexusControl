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
      expect(result.domain).toBe(domain);
      expect(result.url).toBe(`http://${domain}`);
      expect(result.ssl).toBeNull();
      expect(createVhostSpy).toHaveBeenCalledTimes(1);
      expect(createVhostSpy).toHaveBeenCalledWith(domain, expect.objectContaining({
        type: 'proxy',
        target: 'http://127.0.0.1:9123'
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

    test('Rollback safety: if Docker fails before vHost creation, rollback surfaces true Docker error without throwing vHost not-found', async () => {
      const domain = 'rollback-test-v1152.example.com';
      createdDomains.push(domain);

      jest.spyOn(vhostEngine, 'findVHostFile').mockReturnValue(null);
      const deleteVhostSpy = jest.spyOn(vhostEngine, 'deleteVHost');
      jest.spyOn(portInspector, 'findNextAvailablePort').mockResolvedValue(9125);
      jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        callback(new Error('Docker daemon image pull timeout'));
      });

      await expect(appHubEngine.installApp({
        appId: 'uptime-kuma',
        domain,
        enableSSL: false
      })).rejects.toThrow('App installation failed: Docker daemon image pull timeout');

      // vHost was never created, so deleteVHost should never have been called
      expect(deleteVhostSpy).not.toHaveBeenCalled();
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
});
