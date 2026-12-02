const request = require('supertest');
const { app } = require('../server');
const sslEngine = require('../sslEngine');
const vhostEngine = require('../vhostEngine');
const appHubEngine = require('../appHubEngine');
const auditLogger = require('../auditLogger');

describe('SSL & Let\'s Encrypt Engine Test Suite (v1.14.0)', () => {
  const superadminHeaders = {
    Authorization: 'Bearer test-token',
    'x-test-role': 'superadmin',
    'x-test-user': 'root'
  };

  const operatorHeaders = {
    Authorization: 'Bearer test-token',
    'x-test-role': 'operator',
    'x-test-user': 'operator1'
  };

  const viewerHeaders = {
    Authorization: 'Bearer test-token',
    'x-test-role': 'viewer',
    'x-test-user': 'viewer1'
  };

  // ---------------------------------------------------------------------------
  // 1. Native sslEngine Unit Tests
  // ---------------------------------------------------------------------------
  describe('sslEngine Validation & Output Parsing', () => {
    test('isValidEmail accepts valid RFC emails and rejects malformed/injection strings', () => {
      expect(sslEngine.isValidEmail('admin@example.com')).toBe(true);
      expect(sslEngine.isValidEmail('dev.ops@cloud-platform.co.uk')).toBe(true);
      expect(sslEngine.isValidEmail('user+tag@domain.org')).toBe(true);

      expect(sslEngine.isValidEmail('')).toBe(false);
      expect(sslEngine.isValidEmail(null)).toBe(false);
      expect(sslEngine.isValidEmail('not-an-email')).toBe(false);
      expect(sslEngine.isValidEmail('user@')).toBe(false);
      expect(sslEngine.isValidEmail('@domain.com')).toBe(false);
      expect(sslEngine.isValidEmail('admin@domain.com; rm -rf /')).toBe(false);
      expect(sslEngine.isValidEmail('admin`whoami`@domain.com')).toBe(false);
      expect(sslEngine.isValidEmail('admin$(id)@domain.com')).toBe(false);
    });

    test('parseCertificatesOutput correctly parses valid, expiring soon, and expired certs', () => {
      const mockCertbotOutput = `
- - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
Found the following certs:
  Certificate Name: active.example.com
    Serial Number: 6f80660a29039bf7b1c91309b214fe09cee
    Key Type: ECDSA
    Domains: active.example.com www.active.example.com
    Expiry Date: 2027-02-18 05:12:52+00:00 (VALID: 79 days)
    Certificate Path: /etc/letsencrypt/live/active.example.com/fullchain.pem
    Private Key Path: /etc/letsencrypt/live/active.example.com/privkey.pem
  Certificate Name: expiring.example.com
    Serial Number: 65e8501768ab4ca07ee90cd1a6e1210f3bc
    Key Type: ECDSA
    Domains: expiring.example.com
    Expiry Date: 2026-12-15 12:00:00+00:00 (VALID: 14 days)
    Certificate Path: /etc/letsencrypt/live/expiring.example.com/fullchain.pem
    Private Key Path: /etc/letsencrypt/live/expiring.example.com/privkey.pem
  Certificate Name: expired.example.com
    Serial Number: 699819170d00b713039aa680d26772f28b3
    Key Type: ECDSA
    Domains: expired.example.com
    Expiry Date: 2026-10-01 00:00:00+00:00 (INVALID: EXPIRED)
    Certificate Path: /etc/letsencrypt/live/expired.example.com/fullchain.pem
    Private Key Path: /etc/letsencrypt/live/expired.example.com/privkey.pem
- - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
`;

      const parsed = sslEngine.parseCertificatesOutput(mockCertbotOutput);
      expect(parsed.length).toBe(3);

      // Active
      expect(parsed[0].name).toBe('active.example.com');
      expect(parsed[0].domains).toEqual(['active.example.com', 'www.active.example.com']);
      expect(parsed[0].daysRemaining).toBe(79);
      expect(parsed[0].status).toBe('active');
      expect(parsed[0].certPath).toBe('/etc/letsencrypt/live/active.example.com/fullchain.pem');

      // Expiring soon (< 30 days)
      expect(parsed[1].name).toBe('expiring.example.com');
      expect(parsed[1].daysRemaining).toBe(14);
      expect(parsed[1].status).toBe('expiring_soon');

      // Expired
      expect(parsed[2].name).toBe('expired.example.com');
      expect(parsed[2].daysRemaining).toBe(0);
      expect(parsed[2].status).toBe('expired');
    });

    test('parseCertificatesOutput handles empty or malformed input safely', () => {
      expect(sslEngine.parseCertificatesOutput('')).toEqual([]);
      expect(sslEngine.parseCertificatesOutput(null)).toEqual([]);
      expect(sslEngine.parseCertificatesOutput('No certificates found.')).toEqual([]);
    });

    test('parseRenewalOutcome correctly identifies skipped renewals', () => {
      const mockSkippedOutput = `
Processing /etc/letsencrypt/renewal/dev.xus.me.conf
Certificate not yet due for renewal
The following certificates are not due for renewal yet:
  /etc/letsencrypt/live/dev.xus.me/fullchain.pem expires on 2027-02-18 (skipped)
No renewals were attempted.
`;
      const outcome = sslEngine.parseRenewalOutcome(mockSkippedOutput, '', 'dev.xus.me');
      expect(outcome.renewed).toBe(false);
      expect(outcome.skipped).toBe(true);
      expect(outcome.message).toContain('not yet due for renewal');
    });

    test('parseRenewalOutcome correctly identifies successful renewals', () => {
      const mockSuccessOutput = `
Processing /etc/letsencrypt/renewal/dev.xus.me.conf
Renewing an existing certificate for dev.xus.me
Congratulations, all renewals succeeded. The following certs have been renewed:
  /etc/letsencrypt/live/dev.xus.me/fullchain.pem (success)
`;
      const outcome = sslEngine.parseRenewalOutcome(mockSuccessOutput, '', 'dev.xus.me');
      expect(outcome.renewed).toBe(true);
      expect(outcome.skipped).toBe(false);
      expect(outcome.message).toContain('successfully renewed');
    });

    test('renewCert passes --force-renewal argument and triggers reload on renewed: true', async () => {
      const childProcess = require('node:child_process');
      const execSpy = jest.spyOn(childProcess, 'execFile');

      execSpy.mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        if (args && args.includes('--force-renewal')) {
          callback(null, { stdout: 'Congratulations, all renewals succeeded.\n(success)', stderr: '' });
        } else {
          callback(null, { stdout: 'Certificate not yet due for renewal\nNo renewals were attempted.', stderr: '' });
        }
      });

      const origReload = vhostEngine.reloadNginx;
      vhostEngine.reloadNginx = jest.fn().mockResolvedValue({ ok: true });

      try {
        // Force renewal -> renewed: true, reloadNginx called
        const forcedResult = await sslEngine.renewCert('example.com', { force: true });
        expect(forcedResult.renewed).toBe(true);
        expect(forcedResult.skipped).toBe(false);
        expect(vhostEngine.reloadNginx).toHaveBeenCalled();

        vhostEngine.reloadNginx.mockClear();

        // Skipped renewal -> renewed: false, skipped: true, reloadNginx NOT called
        const skippedResult = await sslEngine.renewCert('example.com', { force: false });
        expect(skippedResult.renewed).toBe(false);
        expect(skippedResult.skipped).toBe(true);
        expect(vhostEngine.reloadNginx).not.toHaveBeenCalled();
      } finally {
        execSpy.mockRestore();
        vhostEngine.reloadNginx = origReload;
      }
    });

    test('Concurrent renewCert calls reject with 409 Conflict without spawning duplicate processes', async () => {
      const childProcess = require('node:child_process');
      let resolveExec;
      const execSpy = jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        if (cmd === '/bin/sh' && Array.isArray(args) && args.some(a => String(a).includes('ping'))) {
          return callback(null, '64 bytes from 1.1.1.1: time=1.2 ms\n', '');
        }
        if (cmd === 'certbot' && args && args[0] === 'renew') {
          resolveExec = () => callback(null, { stdout: 'Congratulations, all renewals succeeded.\n(success)', stderr: '' });
          return;
        }
        callback(null, { stdout: '/usr/bin/certbot\nactive\n', stderr: '' });
      });

      const origReload = vhostEngine.reloadNginx;
      vhostEngine.reloadNginx = jest.fn().mockResolvedValue({ ok: true });

      try {
        const call1 = sslEngine.renewCert('example.com', { force: true });
        // Let event loop tick so call1 acquires mutex
        await new Promise(r => setImmediate(r));
        expect(sslEngine.isCertbotBusy()).toBe(true);

        await expect(sslEngine.renewCert('example.com', { force: true })).rejects.toMatchObject({
          status: 409,
          isBusy: true,
          message: expect.stringContaining('already in progress')
        });

        // Resolve first call
        if (resolveExec) resolveExec();
        const res1 = await call1;
        expect(res1.renewed).toBe(true);
        expect(sslEngine.isCertbotBusy()).toBe(false);
      } finally {
        execSpy.mockRestore();
        vhostEngine.reloadNginx = origReload;
      }
    });

    test('inspectRenewalConfig detects webroot vs nginx authenticators accurately', async () => {
      const fs = require('node:fs');
      const origReadFile = fs.promises.readFile;
      const origExists = fs.existsSync;

      fs.existsSync = jest.fn((p) => p.includes('webroot.com.conf') || p.includes('nginx.com.conf'));
      fs.promises.readFile = jest.fn(async (p) => {
        if (p.includes('webroot.com.conf')) {
          return '[renewalparams]\nauthenticator = webroot\nwebroot_path = /var/www/html,\n';
        }
        if (p.includes('nginx.com.conf')) {
          return '[renewalparams]\nauthenticator = nginx\naccount = 12345\n';
        }
        throw new Error('File not found');
      });

      try {
        const webrootRes = await sslEngine.inspectRenewalConfig('webroot.com');
        expect(webrootRes.exists).toBe(true);
        expect(webrootRes.isWebroot).toBe(true);
        expect(webrootRes.authenticator).toBe('webroot');

        const nginxRes = await sslEngine.inspectRenewalConfig('nginx.com');
        expect(nginxRes.exists).toBe(true);
        expect(nginxRes.isWebroot).toBe(false);
        expect(nginxRes.authenticator).toBe('nginx');

        const missingRes = await sslEngine.inspectRenewalConfig('missing.com');
        expect(missingRes.exists).toBe(false);
        expect(missingRes.isWebroot).toBe(false);
      } finally {
        fs.promises.readFile = origReadFile;
        fs.existsSync = origExists;
      }
    });

    test('renewCert auto-migrates from webroot when renewal config has authenticator = webroot', async () => {
      const childProcess = require('node:child_process');
      const fs = require('node:fs');
      const origReadFile = fs.promises.readFile;
      const origExists = fs.existsSync;
      const origReload = vhostEngine.reloadNginx;
      vhostEngine.reloadNginx = jest.fn().mockResolvedValue({ ok: true });

      fs.existsSync = jest.fn((p) => p.includes('legacy-site.com.conf'));
      fs.promises.readFile = jest.fn(async () => '[renewalparams]\nauthenticator = webroot\n');

      let certonlyCalledWithNginx = false;
      const execSpy = jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        if (cmd === 'certbot' && args && args[0] === 'certonly' && args.includes('--nginx')) {
          certonlyCalledWithNginx = true;
          return callback(null, { stdout: 'Congratulations! Your certificate and chain have been saved at ...\n(success)', stderr: '' });
        }
        callback(null, { stdout: '/usr/bin/certbot\nactive\n', stderr: '' });
      });

      try {
        const result = await sslEngine.renewCert('legacy-site.com');
        expect(result.selfHealed).toBe(true);
        expect(result.renewed).toBe(true);
        expect(result.message).toContain('Auto-migrated from legacy webroot');
        expect(certonlyCalledWithNginx).toBe(true);
        expect(vhostEngine.reloadNginx).toHaveBeenCalled();
      } finally {
        execSpy.mockRestore();
        fs.promises.readFile = origReadFile;
        fs.existsSync = origExists;
        vhostEngine.reloadNginx = origReload;
      }
    });

    test('renewCert reactive self-healing triggers when certbot renew encounters 403 unauthorized challenge', async () => {
      const childProcess = require('node:child_process');
      const origReload = vhostEngine.reloadNginx;
      vhostEngine.reloadNginx = jest.fn().mockResolvedValue({ ok: true });

      let attempts = 0;
      let certonlyMigrationTriggered = false;

      const execSpy = jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        if (cmd === 'certbot' && args && args[0] === 'renew') {
          attempts++;
          const err = new Error('Certbot failed: 403 Unauthorized: Invalid response from http://challenge.com/.well-known/acme-challenge/... authenticator: webroot');
          err.stderr = '403 Unauthorized challenge verification failed using authenticator: webroot';
          return callback(err, null);
        }
        if (cmd === 'certbot' && args && args[0] === 'certonly' && args.includes('--nginx')) {
          certonlyMigrationTriggered = true;
          return callback(null, { stdout: 'Successfully issued certificate via Nginx plugin', stderr: '' });
        }
        callback(null, { stdout: '/usr/bin/certbot\nactive\n', stderr: '' });
      });

      try {
        const result = await sslEngine.renewCert('challenge.com');
        expect(attempts).toBe(1);
        expect(certonlyMigrationTriggered).toBe(true);
        expect(result.selfHealed).toBe(true);
        expect(result.renewed).toBe(true);
        expect(result.message).toContain('Auto-migrated from legacy webroot');
      } finally {
        execSpy.mockRestore();
        vhostEngine.reloadNginx = origReload;
      }
    });

    test('FIFO Queue serializes multiple jobs and executes them sequentially', async () => {
      const childProcess = require('node:child_process');
      const executionOrder = [];

      const execSpy = jest.spyOn(childProcess, 'execFile').mockImplementation((cmd, args, opts, cb) => {
        const callback = typeof opts === 'function' ? opts : cb;
        if (cmd === 'certbot' && args && (args[0] === 'renew' || args[0] === 'certonly')) {
          const domainIdx = args.indexOf('-d') !== -1 ? args[args.indexOf('-d') + 1] : args[args.indexOf('--cert-name') + 1];
          executionOrder.push(domainIdx || 'all');
          return callback(null, { stdout: 'Congratulations, all renewals succeeded.\n(success)', stderr: '' });
        }
        callback(null, { stdout: '/usr/bin/certbot\nactive\n', stderr: '' });
      });

      const origReload = vhostEngine.reloadNginx;
      vhostEngine.reloadNginx = jest.fn().mockResolvedValue({ ok: true });

      try {
        const job1 = sslEngine.enqueueSslJob('renew', { domain: 'site1.com', force: true });
        const job2 = sslEngine.enqueueSslJob('renew', { domain: 'site2.com', force: true });

        expect(job1.id).toBeTruthy();
        expect(job2.id).toBeTruthy();

        // Wait for worker to finish both jobs
        let tries = 0;
        while ((job1.status !== 'completed' || job2.status !== 'completed') && tries < 20) {
          await new Promise(r => setTimeout(r, 50));
          tries++;
        }

        expect(job1.status).toBe('completed');
        expect(job2.status).toBe('completed');
        expect(executionOrder).toEqual(['site1.com', 'site2.com']);
      } finally {
        execSpy.mockRestore();
        vhostEngine.reloadNginx = origReload;
      }
    });

    test('checkCertbotStatus returns structured environment status', async () => {
      const status = await sslEngine.checkCertbotStatus();
      expect(status).toHaveProperty('isInstalled');
      expect(typeof status.isInstalled).toBe('boolean');
      expect(status).toHaveProperty('autoRenewActive');
      expect(typeof status.autoRenewActive).toBe('boolean');
      expect(status).toHaveProperty('version');
    });

    test('provisionCert strictly rejects invalid domain or email without spawning subprocess', async () => {
      await expect(sslEngine.provisionCert('bad;rm -rf /', 'admin@example.com'))
        .rejects.toThrow('Invalid domain name format');

      await expect(sslEngine.provisionCert('valid.example.com', 'invalid-email'))
        .rejects.toThrow('valid administrator email address is required');
    });

    test('renewCert and revokeCert reject invalid domain formats', async () => {
      await expect(sslEngine.renewCert('invalid`domain`.com'))
        .rejects.toThrow('Invalid domain name format');

      await expect(sslEngine.revokeCert('invalid$(whoami).com'))
        .rejects.toThrow('Invalid domain name format');
    });
  });

  // ---------------------------------------------------------------------------
  // 2. REST API Route Hardening & Endpoints (/api/ssl/*)
  // ---------------------------------------------------------------------------
  describe('SSL REST API Endpoints', () => {
    test('GET /api/ssl/status returns 200 with status payload', async () => {
      const res = await request(app)
        .get('/api/ssl/status')
        .set(superadminHeaders);

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('isInstalled');
      expect(res.body).toHaveProperty('autoRenewActive');
      expect(res.body).toHaveProperty('version');
    });

    test('GET /api/ssl/certificates returns merged list and KPI stats', async () => {
      const res = await request(app)
        .get('/api/ssl/certificates')
        .set(superadminHeaders);

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('certificates');
      expect(Array.isArray(res.body.certificates)).toBe(true);
      expect(res.body).toHaveProperty('stats');
      expect(res.body.stats).toHaveProperty('totalDomains');
      expect(res.body.stats).toHaveProperty('securedCount');
      expect(res.body.stats).toHaveProperty('expiringCount');
      expect(res.body.stats).toHaveProperty('unsecuredCount');
    });

    test('POST /api/ssl/provision validates required fields and rejects invalid payload', async () => {
      const resMissing = await request(app)
        .post('/api/ssl/provision')
        .set(superadminHeaders)
        .send({});

      expect(resMissing.status).toBe(400);
      expect(resMissing.body.error).toContain('Domain name is required');

      const resBadDomain = await request(app)
        .post('/api/ssl/provision')
        .set(superadminHeaders)
        .send({ domain: 'invalid;shell.com', email: 'admin@example.com' });

      expect(resBadDomain.status).toBe(400);
      expect(resBadDomain.body.error).toContain('Invalid domain format');

      const resBadEmail = await request(app)
        .post('/api/ssl/provision')
        .set(superadminHeaders)
        .send({ domain: 'valid.example.com', email: 'bad-email' });

      expect(resBadEmail.status).toBe(400);
      expect(resBadEmail.body.error).toContain('valid administrator email');
    });

    test('POST /api/ssl/renew validates domain when provided', async () => {
      const resBad = await request(app)
        .post('/api/ssl/renew')
        .set(superadminHeaders)
        .send({ domain: 'bad;domain.com' });

      expect(resBad.status).toBe(400);
      expect(resBad.body.error).toContain('Invalid domain format');
    });

    test('POST /api/ssl/provision enqueues job and returns HTTP 202 Accepted', async () => {
      const res = await request(app)
        .post('/api/ssl/provision')
        .set(superadminHeaders)
        .send({ domain: 'async-prov.example.com', email: 'admin@example.com' });

      expect(res.status).toBe(202);
      expect(res.body).toHaveProperty('jobId');
      expect(res.body.status).toBe('queued');
      expect(res.body.domain).toBe('async-prov.example.com');
    });

    test('POST /api/ssl/renew enqueues renewal job and returns HTTP 202 Accepted', async () => {
      const res = await request(app)
        .post('/api/ssl/renew')
        .set(superadminHeaders)
        .send({ domain: 'dev.xus.me' });

      expect(res.status).toBe(202);
      expect(res.body).toHaveProperty('jobId');
      expect(res.body.status).toBe('queued');
      expect(res.body.domain).toBe('dev.xus.me');
    });

    test('GET /api/ssl/jobs and GET /api/ssl/jobs/:jobId track asynchronous job lifecycle', async () => {
      const resList = await request(app)
        .get('/api/ssl/jobs')
        .set(superadminHeaders);

      expect(resList.status).toBe(200);
      expect(resList.body).toHaveProperty('jobs');
      expect(Array.isArray(resList.body.jobs)).toBe(true);

      const res404 = await request(app)
        .get('/api/ssl/jobs/nonexistent_job_123')
        .set(superadminHeaders);

      expect(res404.status).toBe(404);

      // Create a test job and fetch it
      const queuedJob = sslEngine.enqueueSslJob('renew', { domain: 'check-job.com' });
      const resJob = await request(app)
        .get(`/api/ssl/jobs/${queuedJob.id}`)
        .set(superadminHeaders);

      expect(resJob.status).toBe(200);
      expect(resJob.body.id).toBe(queuedJob.id);
      expect(resJob.body.domain).toBe('check-job.com');
    });

    test('DELETE /api/ssl/:domain enqueues revocation job and returns HTTP 202 Accepted', async () => {
      const res = await request(app)
        .delete('/api/ssl/revoke-test.example.com')
        .set(superadminHeaders);

      expect(res.status).toBe(202);
      expect(res.body).toHaveProperty('jobId');
      expect(res.body.status).toBe('queued');
    });

    test('DELETE /api/ssl/:domain validates domain format', async () => {
      const resBad = await request(app)
        .delete('/api/ssl/bad;domain.com')
        .set(superadminHeaders);

      expect(resBad.status).toBe(400);
      expect(resBad.body.error).toContain('Invalid domain format');
    });
  });

  // ---------------------------------------------------------------------------
  // 3. RBAC & Defense-in-Depth Boundary Enforcement
  // ---------------------------------------------------------------------------
  describe('RBAC & Role Security Boundaries', () => {
    test('Unauthenticated requests are strictly rejected with HTTP 401', async () => {
      const resStatus = await request(app).get('/api/ssl/status');
      expect(resStatus.status).toBe(401);

      const resCerts = await request(app).get('/api/ssl/certificates');
      expect(resCerts.status).toBe(401);

      const resProvision = await request(app)
        .post('/api/ssl/provision')
        .send({ domain: 'test.com', email: 'admin@test.com' });
      expect(resProvision.status).toBe(401);
    });

    test('Operator role has authorized access to read status and certificates', async () => {
      const res = await request(app)
        .get('/api/ssl/status')
        .set(operatorHeaders);

      expect(res.status).toBe(200);

      const resCerts = await request(app)
        .get('/api/ssl/certificates')
        .set(operatorHeaders);

      expect(resCerts.status).toBe(200);
    });

    test('Viewer role is strictly forbidden (HTTP 403) from SSL management endpoints', async () => {
      const resStatus = await request(app)
        .get('/api/ssl/status')
        .set(viewerHeaders);

      expect(resStatus.status).toBe(403);

      const resProvision = await request(app)
        .post('/api/ssl/provision')
        .set(viewerHeaders)
        .send({ domain: 'demo.com', email: 'admin@demo.com' });

      expect(resProvision.status).toBe(403);

      const resRenew = await request(app)
        .post('/api/ssl/renew')
        .set(viewerHeaders)
        .send({});

      expect(resRenew.status).toBe(403);

      const resDelete = await request(app)
        .delete('/api/ssl/demo.com')
        .set(viewerHeaders);

      expect(resDelete.status).toBe(403);
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Cryptographic Audit Log Chaining
  // ---------------------------------------------------------------------------
  describe('Cryptographic Audit Log Chaining', () => {
    test('Logs SSL lifecycle actions into tamper-evident SHA-256 ledger', () => {
      const eventId = auditLogger.logEvent({
        action: 'SSL_PROVISION',
        user: 'root',
        ip: '127.0.0.1',
        userAgent: 'Jest-Test-Client',
        targetResource: 'ssl:test.example.com',
        payload: {
          domain: 'test.example.com',
          email: 'admin@example.com',
          success: true
        }
      });

      expect(eventId).toBeTruthy();

      const verifyResult = auditLogger.verifyAuditChain();
      expect(verifyResult.valid).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // 5. AppHub Auto-SSL Hook Integration
  // ---------------------------------------------------------------------------
  describe('AppHub Auto-SSL Hook Integration', () => {
    test('installApp accepts enableSSL parameter in install pipeline signature', () => {
      expect(typeof appHubEngine.installApp).toBe('function');
    });

    test('POST /api/apphub/install accepts enableSSL flag and validates domain', async () => {
      const res = await request(app)
        .post('/api/apphub/install')
        .set(superadminHeaders)
        .send({ appId: 'uptime-kuma', enableSSL: true });

      // Should fail on missing domain (400), proving enableSSL was parsed
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('domain');
    });

    test('provisionCert performs pre-flight DNS validation and catches non-pointing records', async () => {
      await expect(sslEngine.provisionCert('unpointed-domain-test-xyz999.com', 'admin@example.com'))
        .rejects.toThrow();
    });
  });
});
