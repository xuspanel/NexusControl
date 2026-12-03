const request = require('supertest');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const https = require('node:https');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { app } = require('../server');
const vhostEngine = require('../vhostEngine');
const portInspector = require('../portInspector');
const auditLogger = require('../auditLogger');

describe('Enterprise Nginx vHost & Domain Manager Integration', () => {
  const authHeader = { Authorization: 'Bearer test-token' };
  const testDir = path.join('/tmp', `nexus_vhost_test_${Date.now()}`);

  beforeAll(() => {
    if (!fs.existsSync(testDir)) {
      fs.mkdirSync(testDir, { recursive: true });
    }
  });

  afterAll(() => {
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  describe('RFC Domain Validation & Security Gate', () => {
    test('Accepts valid RFC-compliant domain names', () => {
      expect(vhostEngine.isValidDomain('example.com')).toBe(true);
      expect(vhostEngine.isValidDomain('sub.example.com')).toBe(true);
      expect(vhostEngine.isValidDomain('api-v2.cloud.co.uk')).toBe(true);
      expect(vhostEngine.isValidDomain('nexus-demo.xus.me')).toBe(true);
    });

    test('Strictly rejects invalid domain names and shell injection attempts', () => {
      expect(vhostEngine.isValidDomain('')).toBe(false);
      expect(vhostEngine.isValidDomain(null)).toBe(false);
      expect(vhostEngine.isValidDomain('example')).toBe(false);
      expect(vhostEngine.isValidDomain('.example.com')).toBe(false);
      expect(vhostEngine.isValidDomain('example..com')).toBe(false);
      expect(vhostEngine.isValidDomain('test.com; rm -rf /')).toBe(false);
      expect(vhostEngine.isValidDomain('test`whoami`.com')).toBe(false);
      expect(vhostEngine.isValidDomain('test$(id).com')).toBe(false);
      expect(vhostEngine.isValidDomain('domain.com && cat /etc/passwd')).toBe(false);
      expect(vhostEngine.isValidDomain('bad domain.com')).toBe(false);
    });
  });

  describe('Nginx Configuration Template Engine', () => {
    test('Renders Reverse Proxy template with WebSockets, SSE non-buffering, and real IP headers', () => {
      const template = vhostEngine.renderVHostTemplate('proxy.test.com', {
        type: 'proxy',
        target: 'http://127.0.0.1:8888',
        supportWebSocket: true,
        supportSse: true,
        clientMaxBodySize: '100M'
      });

      expect(template).toContain(vhostEngine.SIGNATURE_HEADER);
      expect(template).toContain('server_name proxy.test.com;');
      expect(template).toContain('proxy_pass http://127.0.0.1:8888;');
      expect(template).toContain('proxy_set_header Upgrade $http_upgrade;');
      expect(template).toContain('proxy_buffering off;');
      expect(template).toContain('proxy_cache off;');
      expect(template).toContain('proxy_set_header X-Real-IP $remote_addr;');
      expect(template).toContain('proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;');
      expect(template).toContain('client_max_body_size 100M;');
    });

    test('Renders Static Site template with web root directory and try_files fallback', () => {
      const template = vhostEngine.renderVHostTemplate('static.test.com', {
        type: 'static',
        webRoot: '/var/www/static.test.com/html'
      });

      expect(template).toContain(vhostEngine.SIGNATURE_HEADER);
      expect(template).toContain('server_name static.test.com;');
      expect(template).toContain('root /var/www/static.test.com/html;');
      expect(template).toContain('try_files $uri $uri/ =404;');
    });

    test('Renders Redirect template with 301 / 302 HTTP status codes', () => {
      const template301 = vhostEngine.renderVHostTemplate('redirect.test.com', {
        type: 'redirect',
        target: 'https://newdomain.com',
        redirectCode: 301
      });

      expect(template301).toContain(vhostEngine.SIGNATURE_HEADER);
      expect(template301).toContain('return 301 https://newdomain.com$request_uri;');

      const template302 = vhostEngine.renderVHostTemplate('temp.test.com', {
        type: 'redirect',
        target: 'https://staging.newdomain.com',
        redirectCode: 302
      });

      expect(template302).toContain('return 302 https://staging.newdomain.com$request_uri;');
    });
  });

  describe('Pre-Flight DNS Check & REST Endpoints', () => {
    test('GET /api/vhosts/dns-check/:domain verifies domain A-records', async () => {
      const ipSpy = jest.spyOn(vhostEngine, 'getServerPublicIpv4').mockResolvedValue('203.0.113.10');
      try {
        const res = await request(app)
          .get('/api/vhosts/dns-check/example.com')
          .set(authHeader);

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('domain', 'example.com');
        expect(res.body).toHaveProperty('expectedIp', '203.0.113.10');
        expect(res.body).toHaveProperty('matches');
      } finally {
        ipSpy.mockRestore();
      }
    });

    test('GET /api/vhosts lists managed virtual hosts and SSL metadata', async () => {
      const res = await request(app)
        .get('/api/vhosts')
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    test('POST /api/vhosts rejects missing or invalid domain names', async () => {
      const resMissing = await request(app)
        .post('/api/vhosts')
        .set(authHeader)
        .send({});

      expect(resMissing.status).toBe(400);
      expect(resMissing.body.error).toContain('Domain name is required');

      const resInvalid = await request(app)
        .post('/api/vhosts')
        .set(authHeader)
        .send({ domain: 'invalid;rm -rf' });

      expect(resInvalid.status).toBe(400);
      expect(resInvalid.body.error).toContain('Invalid domain name format');
    });

    test('POST /api/vhosts/:domain/ssl rejects missing administrator email', async () => {
      const res = await request(app)
        .post('/api/vhosts/test.example.com/ssl')
        .set(authHeader)
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Administrator email is required');
    });

    test('PUT /api/vhosts/:domain validates domain format', async () => {
      const res = await request(app)
        .put('/api/vhosts/invalid_domain;bad')
        .set(authHeader)
        .send({ type: 'proxy', target: 'http://127.0.0.1:8080' });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Invalid domain name format');
    });

    test('POST /api/vhosts/:domain/toggle rejects nonexistent domains', async () => {
      const res = await request(app)
        .post('/api/vhosts/nonexistent.domain.test/toggle')
        .set(authHeader);

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('No vHost found');
    });

    test('DELETE /api/vhosts/:domain rejects nonexistent domains', async () => {
      const res = await request(app)
        .delete('/api/vhosts/nonexistent.domain.test')
        .set(authHeader);

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('does not exist');
    });
  });

  describe('Cryptographic Audit Log Chaining for vHost Mutations', () => {
    test('Logs VHOST_CREATE event into tamper-evident SHA-256 ledger', () => {
      const domain = 'service.company.internal.com';
      const event = auditLogger.logEvent({
        action: 'VHOST_CREATE',
        user: 'root',
        ip: '127.0.0.1',
        userAgent: 'Jest-Supertest',
        targetResource: `vhost:${domain}`,
        payload: {
          domain,
          type: 'proxy',
          target: 'http://127.0.0.1:8888',
          success: true
        }
      });

      expect(event).toHaveProperty('id');
      expect(event.action).toBe('VHOST_CREATE');
      expect(event).toHaveProperty('eventHash');
      expect(event).toHaveProperty('prevHash');

      const verification = auditLogger.verifyAuditChain();
      expect(verification.valid).toBe(true);
    });

    test('Logs VHOST_TOGGLE and VHOST_DELETE events into cryptographic ledger', () => {
      const domain = 'temp-worker.company.com';

      const toggleEvent = auditLogger.logEvent({
        action: 'VHOST_TOGGLE',
        user: 'root',
        ip: '127.0.0.1',
        userAgent: 'Jest-Supertest',
        targetResource: `vhost:${domain}`,
        payload: {
          domain,
          enabled: false,
          success: true
        }
      });

      expect(toggleEvent.action).toBe('VHOST_TOGGLE');

      const deleteEvent = auditLogger.logEvent({
        action: 'VHOST_DELETE',
        user: 'root',
        ip: '127.0.0.1',
        userAgent: 'Jest-Supertest',
        targetResource: `vhost:${domain}`,
        payload: {
          domain,
          success: true
        }
      });

      expect(deleteEvent.action).toBe('VHOST_DELETE');

      const sslEvent = auditLogger.logEvent({
        action: 'SSL_ISSUE',
        user: 'root',
        ip: '127.0.0.1',
        userAgent: 'Jest-Supertest',
        targetResource: `vhost:${domain}`,
        payload: {
          domain,
          email: 'admin@company.com',
          success: true
        }
      });

      expect(sslEvent.action).toBe('SSL_ISSUE');

      // Assert entire hash chain is mathematically intact
      const verification = auditLogger.verifyAuditChain();
      expect(verification.valid).toBe(true);
      expect(verification.count).toBeGreaterThan(0);
    });
  });

  describe('Smart Port Inspector & Auto-Allocator', () => {
    let dummyServer;
    const busyPort = 8997;

    beforeAll((done) => {
      dummyServer = net.createServer();
      dummyServer.listen(busyPort, '127.0.0.1', () => done());
    });

    afterAll((done) => {
      if (dummyServer) {
        dummyServer.close(() => done());
      } else {
        done();
      }
    });

    test('Listening on an active socket correctly reports available: false', async () => {
      const isAvailable = await portInspector.checkPortAvailable(busyPort);
      expect(isAvailable).toBe(false);
    });

    test('Unbound port in range 8080-9999 reports available: true', async () => {
      const nextFree = await portInspector.findNextAvailablePort(8080, 9999);
      expect(typeof nextFree).toBe('number');
      expect(nextFree).toBeGreaterThanOrEqual(8080);
      expect(nextFree).toBeLessThanOrEqual(9999);

      const isAvailable = await portInspector.checkPortAvailable(nextFree);
      expect(isAvailable).toBe(true);
    });

    test('GET /api/vhosts/inspect-port validates port and returns availability and suggestion', async () => {
      // 1. Busy port check
      const resBusy = await request(app)
        .get(`/api/vhosts/inspect-port?port=${busyPort}`)
        .set(authHeader);

      expect(resBusy.status).toBe(200);
      expect(resBusy.body).toHaveProperty('port', busyPort);
      expect(resBusy.body.available).toBe(false);
      expect(resBusy.body).toHaveProperty('suggestedPort');
      expect(typeof resBusy.body.suggestedPort).toBe('number');
      expect(resBusy.body.suggestedPort).not.toBe(busyPort);

      // 2. Invalid port check (out of range)
      const resInvalid = await request(app)
        .get('/api/vhosts/inspect-port?port=70000')
        .set(authHeader);

      expect(resInvalid.status).toBe(400);
      expect(resInvalid.body.error).toContain('Port must be an integer between 1 and 65535');
    });

    test('GET /api/vhosts/next-port returns recommended available port', async () => {
      const res = await request(app)
        .get('/api/vhosts/next-port')
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('suggestedPort');
      expect(typeof res.body.suggestedPort).toBe('number');
      expect(res.body.suggestedPort).toBeGreaterThanOrEqual(8080);
    });

    test('POST /api/vhosts auto-assigns next available port when target is empty for Reverse Proxy', async () => {
      const spy = jest.spyOn(vhostEngine, 'createOrUpdateVHost').mockResolvedValueOnce({
        success: true,
        domain: 'auto-port.example.com',
        type: 'proxy',
        target: 'http://127.0.0.1:8080'
      });

      const res = await request(app)
        .post('/api/vhosts')
        .set(authHeader)
        .send({
          domain: 'auto-port.example.com',
          type: 'proxy'
          // target and upstreamPort omitted
        });

      expect(res.status).toBe(201);
      expect(spy).toHaveBeenCalled();
      const passedConfig = spy.mock.calls[0][1];
      expect(passedConfig.target).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

      // Verify generated Nginx template syntax
      const template = vhostEngine.renderVHostTemplate('auto-port.example.com', passedConfig);
      expect(template).toContain(`proxy_pass ${passedConfig.target};`);
      expect(template).toContain('server_name auto-port.example.com;');

      spy.mockRestore();
    });
  });

  describe('Portability & Brownfield Compatibility (v1.15.4)', () => {
    const originalEnvIp = process.env.SERVER_PUBLIC_IP;

    afterEach(() => {
      jest.restoreAllMocks();
      vhostEngine.clearPublicIpCache();
      if (originalEnvIp === undefined) {
        delete process.env.SERVER_PUBLIC_IP;
      } else {
        process.env.SERVER_PUBLIC_IP = originalEnvIp;
      }
    });

    test('getServerPublicIpv4 respects SERVER_PUBLIC_IP env var and never falls back to hardcoded IP', async () => {
      process.env.SERVER_PUBLIC_IP = '198.51.100.42';
      const ip = await vhostEngine.getServerPublicIpv4();
      expect(ip).toBe('198.51.100.42');

      // When env var is unset and HTTPS endpoints fail, falls back to os.networkInterfaces() or null (never 132.145.70.205)
      delete process.env.SERVER_PUBLIC_IP;
      vhostEngine.clearPublicIpCache();

      jest.spyOn(https, 'get').mockImplementation(() => {
        const req = new EventEmitter();
        req.destroy = jest.fn();
        process.nextTick(() => req.emit('error', new Error('offline')));
        return req;
      });
      jest.spyOn(os, 'networkInterfaces').mockReturnValue({
        lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
        eth0: [{ address: '203.0.113.55', family: 'IPv4', internal: false }]
      });

      const ifaceIp = await vhostEngine.getServerPublicIpv4({ bypassCache: true });
      expect(ifaceIp).toBe('203.0.113.55');
      expect(ifaceIp).not.toBe('132.145.70.205');

      // When no external interface exists either, returns null cleanly
      jest.spyOn(os, 'networkInterfaces').mockReturnValue({
        lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }]
      });
      const noneIp = await vhostEngine.getServerPublicIpv4({ bypassCache: true });
      expect(noneIp).toBeNull();
    });

    test('detectIpSpecificNginxListen detects brownfield IP-specific listen directives and omits them on clean servers', () => {
      const brownfieldDir = path.join(testDir, 'brownfield_conf');
      const cleanDir = path.join(testDir, 'clean_conf');
      fs.mkdirSync(brownfieldDir, { recursive: true });
      fs.mkdirSync(cleanDir, { recursive: true });

      fs.writeFileSync(
        path.join(brownfieldDir, 'legacy.conf'),
        'server {\n  listen 203.0.113.77:80;\n  server_name legacy.example.com;\n}\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(cleanDir, 'standard.conf'),
        'server {\n  listen 80;\n  listen [::]:80;\n  server_name clean.example.com;\n}\n',
        'utf8'
      );

      expect(vhostEngine.detectIpSpecificNginxListen('203.0.113.77', brownfieldDir)).toBe(true);
      expect(vhostEngine.detectIpSpecificNginxListen('203.0.113.77', cleanDir)).toBe(false);
    });

    test('createOrUpdateVHost and enableSsl emit IP-specific listens only on brownfield hosts', async () => {
      const domain = 'brownfield-v1154.example.com';
      const targetConf = path.join(vhostEngine.NGINX_CONF_DIR, `nexus_vhost_${domain}.conf`);

      jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        callback(null, 'syntax is ok', '');
      });
      jest.spyOn(vhostEngine, 'getServerPublicIpv4').mockResolvedValue('203.0.113.88');

      try {
        // 1. Clean server (no IP-specific listens detected)
        jest.spyOn(vhostEngine, 'detectIpSpecificNginxListen').mockReturnValue(false);
        await vhostEngine.createOrUpdateVHost(domain, {
          type: 'proxy',
          target: 'http://127.0.0.1:9001'
        });

        let written = fs.readFileSync(targetConf, 'utf8');
        expect(written).toContain('listen 80;');
        expect(written).toContain('listen [::]:80;');
        expect(written).not.toContain('listen 203.0.113.88:80;');

        // 2. Brownfield server (existing IP-specific listens detected) -> create & enableSsl emit IP-specific binds
        jest.spyOn(vhostEngine, 'detectIpSpecificNginxListen').mockReturnValue(true);
        await vhostEngine.enableSsl(domain, {
          certPath: '/etc/letsencrypt/live/test/fullchain.pem',
          keyPath: '/etc/letsencrypt/live/test/privkey.pem'
        });

        written = fs.readFileSync(targetConf, 'utf8');
        expect(written).toContain('listen 80;');
        expect(written).toContain('listen 203.0.113.88:80;');
        expect(written).toContain('listen [::]:80;');
        expect(written).toContain('listen 443 ssl;');
        expect(written).toContain('listen 203.0.113.88:443 ssl;');
        expect(written).toContain('listen [::]:443 ssl;');
      } finally {
        if (fs.existsSync(targetConf)) fs.unlinkSync(targetConf);
      }
    });
  });

  describe('Nginx Config Viewer & Editor API (Managed + Brownfield + Auto-Rollback)', () => {
    let tmpBase;
    let tmpConfDir;
    let tmpSitesEnabled;
    let origConfDir;
    let origSitesEnabled;

    beforeEach(() => {
      origConfDir = process.env.NGINX_CONF_DIR;
      origSitesEnabled = process.env.NGINX_SITES_ENABLED_DIR;

      tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-nginx-edit-'));
      tmpConfDir = path.join(tmpBase, 'conf.d');
      tmpSitesEnabled = path.join(tmpBase, 'sites-enabled');
      fs.mkdirSync(tmpConfDir, { recursive: true });
      fs.mkdirSync(tmpSitesEnabled, { recursive: true });

      process.env.NGINX_CONF_DIR = tmpConfDir;
      process.env.NGINX_SITES_ENABLED_DIR = tmpSitesEnabled;
    });

    afterEach(() => {
      jest.restoreAllMocks();
      if (origConfDir === undefined) delete process.env.NGINX_CONF_DIR;
      else process.env.NGINX_CONF_DIR = origConfDir;

      if (origSitesEnabled === undefined) delete process.env.NGINX_SITES_ENABLED_DIR;
      else process.env.NGINX_SITES_ENABLED_DIR = origSitesEnabled;

      try {
        if (tmpBase && fs.existsSync(tmpBase)) {
          fs.rmSync(tmpBase, { recursive: true, force: true });
        }
      } catch (_) {}
    });

    test('Resolves both NexusControl-managed and brownfield .conf files (conf.d & sites-enabled) by domain', async () => {
      const managedDomain = 'managed.example.com';
      const managedPath = path.join(tmpConfDir, `nexus_vhost_${managedDomain}.conf`);
      const managedContent = `${vhostEngine.SIGNATURE_HEADER}\n# Domain: ${managedDomain}\nserver {\n    listen 80;\n    server_name ${managedDomain};\n}\n`;
      fs.writeFileSync(managedPath, managedContent, 'utf8');

      const brownfieldConfDomain = 'brownfield-confd.example.com';
      const brownfieldConfPath = path.join(tmpConfDir, 'custom_legacy.conf');
      const brownfieldConfContent = `server {\n    listen 443 ssl;\n    server_name www.${brownfieldConfDomain} ${brownfieldConfDomain};\n}\n`;
      fs.writeFileSync(brownfieldConfPath, brownfieldConfContent, 'utf8');

      const brownfieldSiteDomain = 'brownfield-site.example.com';
      const brownfieldSitePath = path.join(tmpSitesEnabled, brownfieldSiteDomain);
      const brownfieldSiteContent = `server {\n    listen 80;\n    server_name ${brownfieldSiteDomain};\n}\n`;
      fs.writeFileSync(brownfieldSitePath, brownfieldSiteContent, 'utf8');

      const resManaged = await request(app)
        .get(`/api/ssl/nginx-config/${managedDomain}`)
        .set(authHeader);
      expect(resManaged.status).toBe(200);
      expect(resManaged.body.domain).toBe(managedDomain);
      expect(resManaged.body.filePath).toBe(managedPath);
      expect(resManaged.body.managed).toBe(true);
      expect(resManaged.body.content).toBe(managedContent);

      const resConfd = await request(app)
        .get(`/api/ssl/nginx-config/${brownfieldConfDomain}`)
        .set(authHeader);
      expect(resConfd.status).toBe(200);
      expect(resConfd.body.filePath).toBe(brownfieldConfPath);
      expect(resConfd.body.managed).toBe(false);
      expect(resConfd.body.content).toBe(brownfieldConfContent);

      const resSites = await request(app)
        .get(`/api/vhosts/${brownfieldSiteDomain}/config`)
        .set(authHeader);
      expect(resSites.status).toBe(200);
      expect(resSites.body.filePath).toBe(brownfieldSitePath);
      expect(resSites.body.managed).toBe(false);
      expect(resSites.body.content).toBe(brownfieldSiteContent);

      const resMissing = await request(app)
        .get('/api/ssl/nginx-config/no-vhost-exists.example.com')
        .set(authHeader);
      expect(resMissing.status).toBe(404);
    });

    test('Validates via nginx -t, reloads, and logs NGINX_CONFIG_EDIT on valid config save', async () => {
      const domain = 'editable.example.com';
      const confPath = path.join(tmpConfDir, `nexus_vhost_${domain}.conf`);
      const initialContent = `${vhostEngine.SIGNATURE_HEADER}\n# Domain: ${domain}\nserver {\n    listen 80;\n    server_name ${domain};\n}\n`;
      const updatedContent = `${vhostEngine.SIGNATURE_HEADER}\n# Domain: ${domain}\nserver {\n    listen 80;\n    server_name ${domain};\n    client_max_body_size 128M;\n}\n`;
      fs.writeFileSync(confPath, initialContent, 'utf8');

      const testSpy = jest.spyOn(vhostEngine, 'testNginxSyntax').mockResolvedValue({ ok: true, stdout: '', stderr: '' });
      const reloadSpy = jest.spyOn(vhostEngine, 'reloadNginx').mockResolvedValue({ ok: true });
      const auditSpy = jest.spyOn(auditLogger, 'logEvent');

      const res = await request(app)
        .put(`/api/ssl/nginx-config/${domain}`)
        .set(authHeader)
        .send({ content: updatedContent });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(fs.readFileSync(confPath, 'utf8')).toBe(updatedContent);
      expect(testSpy).toHaveBeenCalledTimes(1);
      expect(reloadSpy).toHaveBeenCalledTimes(1);
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'NGINX_CONFIG_EDIT',
          targetResource: `nginx:${domain}`
        })
      );
    });

    test('Automatically rolls back to pre-change backup without reloading when nginx -t fails', async () => {
      const domain = 'rollback.example.com';
      const confPath = path.join(tmpConfDir, `${domain}.conf`);
      const originalContent = `server {\n    listen 80;\n    server_name ${domain};\n}\n`;
      const brokenContent = `server {\n    listen 80\n    invalid_directive_missing_semicolon\n}\n`;
      fs.writeFileSync(confPath, originalContent, 'utf8');

      jest.spyOn(vhostEngine, 'testNginxSyntax').mockResolvedValue({
        ok: false,
        stdout: '',
        stderr: 'nginx: [emerg] unexpected "invalid_directive_missing_semicolon" in /etc/nginx/conf.d/rollback.example.com.conf:3'
      });
      const reloadSpy = jest.spyOn(vhostEngine, 'reloadNginx').mockResolvedValue({ ok: true });

      const res = await request(app)
        .put(`/api/ssl/nginx-config/${domain}`)
        .set(authHeader)
        .send({ content: brokenContent });

      expect(res.status).toBe(400);
      expect(res.body.rolledBack).toBe(true);
      expect(res.body.nginxStderr).toContain('unexpected "invalid_directive_missing_semicolon"');
      expect(reloadSpy).not.toHaveBeenCalled();
      // Verify file was rolled back to exact original content
      expect(fs.readFileSync(confPath, 'utf8')).toBe(originalContent);
    });

    test('Rejects path traversal in domain parameter and out-of-bounds file paths with HTTP 403', async () => {
      const resGetTrav = await request(app)
        .get(`/api/ssl/nginx-config/${encodeURIComponent('../../etc/passwd')}`)
        .set(authHeader);
      expect(resGetTrav.status).toBe(403);
      expect(resGetTrav.body.error).toContain('Path traversal');

      const resPutTrav = await request(app)
        .put(`/api/vhosts/${encodeURIComponent('../nginx.conf')}/config`)
        .set(authHeader)
        .send({ content: 'server {}' });
      expect(resPutTrav.status).toBe(403);
      expect(resPutTrav.body.error).toContain('Path traversal');

      expect(() => vhostEngine.assertSafeNginxConfigPath('/etc/shadow')).toThrow(/outside allowed directories/i);
    });
  });
});
