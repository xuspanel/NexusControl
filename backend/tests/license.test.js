const crypto = require('node:crypto');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app } = require('../server');
const licenseEngine = require('../licenseEngine');
const auditLogger = require('../auditLogger');

const DAY_MS = 24 * 60 * 60 * 1000;

describe('Ed25519 Offline-First Licensing Engine & Soft-Gating Suite', () => {
  const superadminHeader = { Authorization: 'Bearer test-token' };
  let keypair;
  let originalPublicKeyEnv;
  let originalServerUrlEnv;

  function signToken(payloadObj, privKey = keypair.privateKey) {
    const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
    const sigBuf = crypto.sign(null, Buffer.from(payloadB64, 'utf8'), privKey);
    const sigB64 = sigBuf.toString('base64url');
    return `NX1.${payloadB64}.${sigB64}`;
  }

  function makeRoleHeader(role) {
    const secret = process.env.JWT_SECRET || process.env.SESSION_SECRET || 'nexuscontrol-jwt-secret-key-32-chars-min';
    const token = jwt.sign({ id: `test-${role}`, username: `test_${role}`, role }, secret, { expiresIn: '1h' });
    return { Authorization: `Bearer ${token}` };
  }

  function resetLicenseRow({ trialStartedAt = new Date().toISOString(), licenseToken = null, lastVerifiedAt = null, cachedStatus = 'trial_active' } = {}) {
    const db = licenseEngine._getDb();
    const nowIso = lastVerifiedAt || new Date().toISOString();
    db.prepare(`
      UPDATE license_state
      SET license_token = ?, trial_started_at = ?, last_verified_at = ?, last_heartbeat_at = NULL, cached_status = ?, updated_at = ?
      WHERE id = 1
    `).run(licenseToken, trialStartedAt, nowIso, cachedStatus, nowIso);
  }

  beforeAll(() => {
    originalPublicKeyEnv = process.env.LICENSE_PUBLIC_KEY;
    originalServerUrlEnv = process.env.LICENSE_SERVER_URL;

    keypair = crypto.generateKeyPairSync('ed25519');
    process.env.LICENSE_PUBLIC_KEY = keypair.publicKey.export({ type: 'spki', format: 'pem' });
    delete process.env.LICENSE_SERVER_URL;
  });

  beforeEach(() => {
    resetLicenseRow();
  });

  afterAll(() => {
    if (originalPublicKeyEnv === undefined) {
      delete process.env.LICENSE_PUBLIC_KEY;
    } else {
      process.env.LICENSE_PUBLIC_KEY = originalPublicKeyEnv;
    }
    if (originalServerUrlEnv === undefined) {
      delete process.env.LICENSE_SERVER_URL;
    } else {
      process.env.LICENSE_SERVER_URL = originalServerUrlEnv;
    }
    resetLicenseRow();
  });

  describe('Trial Lifecycle & Machine Fingerprinting', () => {
    test('Fresh boot starts a 14-day trial_active state with deterministic 64-char machineHash', () => {
      const hash1 = licenseEngine.getMachineHash();
      const hash2 = licenseEngine.getMachineHash();
      expect(hash1).toMatch(/^[a-f0-9]{64}$/);
      expect(hash1).toBe(hash2);

      const status = licenseEngine.getLicenseStatus();
      expect(status.state).toBe('trial_active');
      expect(status.tier).toBe('trial');
      expect(status.daysRemaining).toBe(14);
      expect(status.machineHash).toBe(hash1);
      expect(status.clockTamper).toBe(false);
      expect(status.features).toEqual(expect.arrayContaining(['s3_sync', 'gdrive_sync', 'rbac', 'audit_ledger', 'whitelabel']));
    });

    test('Trial transitions to expired after 14 days without an activated license', () => {
      const fifteenDaysAgo = new Date(Date.now() - 15 * DAY_MS).toISOString();
      resetLicenseRow({ trialStartedAt: fifteenDaysAgo });

      const status = licenseEngine.getLicenseStatus();
      expect(status.state).toBe('expired');
      expect(status.tier).toBe('trial');
      expect(status.daysRemaining).toBe(0);
      expect(status.features).toEqual([]);
    });

    test('syncTrialWithServer overwrites fresh local trial_started_at when server reports an earlier start (20 days ago)', async () => {
      const originalFetch = global.fetch;
      const twentyDaysAgoIso = new Date(Date.now() - 20 * DAY_MS).toISOString();
      process.env.LICENSE_SERVER_URL = 'https://license.example.test';

      global.fetch = jest.fn().mockResolvedValue({
        status: 200,
        ok: true,
        json: async () => ({ trialStartedAt: twentyDaysAgoIso })
      });

      try {
        const result = await licenseEngine.syncTrialWithServer();
        expect(result.synced).toBe(true);
        expect(result.updated).toBe(true);
        expect(global.fetch).toHaveBeenCalledWith(
          'https://license.example.test/v1/trial/start',
          expect.objectContaining({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ machineHash: licenseEngine.getMachineHash() })
          })
        );

        const status = licenseEngine.getLicenseStatus();
        expect(status.state).toBe('expired');
        expect(status.tier).toBe('trial');
        expect(status.daysRemaining).toBe(0);
      } finally {
        global.fetch = originalFetch;
        delete process.env.LICENSE_SERVER_URL;
      }
    });

    test('syncTrialWithServer preserves local trial_started_at when server returns a newer timestamp', async () => {
      const originalFetch = global.fetch;
      const fiveDaysAgoIso = new Date(Date.now() - 5 * DAY_MS).toISOString();
      const oneDayAgoIso = new Date(Date.now() - 1 * DAY_MS).toISOString();
      resetLicenseRow({ trialStartedAt: fiveDaysAgoIso });
      process.env.LICENSE_SERVER_URL = 'https://license.example.test';

      global.fetch = jest.fn().mockResolvedValue({
        status: 200,
        ok: true,
        json: async () => ({ trialStartedAt: oneDayAgoIso })
      });

      try {
        const result = await licenseEngine.syncTrialWithServer();
        expect(result.synced).toBe(true);
        expect(result.updated).toBe(false);

        const row = licenseEngine._getDb().prepare('SELECT trial_started_at FROM license_state WHERE id = 1').get();
        expect(row.trial_started_at).toBe(fiveDaysAgoIso);
      } finally {
        global.fetch = originalFetch;
        delete process.env.LICENSE_SERVER_URL;
      }
    });

    test('syncTrialWithServer fails gracefully when server is unreachable and keeps local trial_active', async () => {
      const originalFetch = global.fetch;
      process.env.LICENSE_SERVER_URL = 'https://license.example.test';

      global.fetch = jest.fn().mockRejectedValue(new Error('ETIMEDOUT'));

      try {
        const result = await licenseEngine.syncTrialWithServer();
        expect(result.synced).toBe(false);
        expect(result.updated).toBe(false);

        const status = licenseEngine.getLicenseStatus();
        expect(status.state).toBe('trial_active');
        expect(status.daysRemaining).toBe(14);
      } finally {
        global.fetch = originalFetch;
        delete process.env.LICENSE_SERVER_URL;
      }
    });
  });

  describe('Ed25519 NX1 Token Verification Across Tiers', () => {
    test('Verifies valid pro, agency, and enterprise (wildcard air-gapped) tokens', async () => {
      const machineHash = licenseEngine.getMachineHash();
      const now = Date.now();
      const futureIso = new Date(now + 180 * DAY_MS).toISOString();

      // Pro (1 server, machine-bound)
      const proToken = signToken({
        license_id: 'LIC-PRO-001',
        tier: 'pro',
        max_nodes: 1,
        issued_at: new Date(now).toISOString(),
        expires_at: futureIso,
        offline_grace_days: 14,
        air_gapped: false,
        machine_hash: machineHash,
        features: ['s3_sync', 'gdrive_sync', 'rbac', 'audit_ledger']
      });
      const proStatus = await licenseEngine.activateLicense(proToken);
      expect(proStatus.state).toBe('licensed_active');
      expect(proStatus.tier).toBe('pro');
      expect(proStatus.maxNodes).toBe(1);
      expect(proStatus.licenseId).toBe('LIC-PRO-001');

      // Agency (5 servers, machine-bound)
      const agencyToken = signToken({
        license_id: 'LIC-AGY-005',
        tier: 'agency',
        max_nodes: 5,
        issued_at: new Date(now).toISOString(),
        expires_at: futureIso,
        offline_grace_days: 14,
        air_gapped: false,
        machine_hash: machineHash,
        features: ['s3_sync', 'gdrive_sync', 'rbac', 'audit_ledger', 'whitelabel']
      });
      const agencyStatus = await licenseEngine.activateLicense(agencyToken);
      expect(agencyStatus.state).toBe('licensed_active');
      expect(agencyStatus.tier).toBe('agency');
      expect(agencyStatus.maxNodes).toBe(5);
      expect(agencyStatus.features).toContain('whitelabel');

      // Enterprise (unlimited, wildcard machine_hash: null, air-gapped)
      const entToken = signToken({
        license_id: 'LIC-ENT-999',
        tier: 'enterprise',
        max_nodes: -1,
        issued_at: new Date(now).toISOString(),
        expires_at: futureIso,
        offline_grace_days: 30,
        air_gapped: true,
        machine_hash: null,
        features: ['s3_sync', 'gdrive_sync', 'rbac', 'audit_ledger', 'whitelabel']
      });
      const entStatus = await licenseEngine.activateLicense(entToken);
      expect(entStatus.state).toBe('licensed_active');
      expect(entStatus.tier).toBe('enterprise');
      expect(entStatus.maxNodes).toBe(-1);
      expect(entStatus.airGapped).toBe(true);
    });

    test('Rejects tampered signatures and mismatched machine_hash tokens', async () => {
      const machineHash = licenseEngine.getMachineHash();
      const validToken = signToken({
        license_id: 'LIC-PRO-TAMPER',
        tier: 'pro',
        max_nodes: 1,
        issued_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 90 * DAY_MS).toISOString(),
        offline_grace_days: 14,
        air_gapped: false,
        machine_hash: machineHash
      });

      // Tamper with payload segment
      const parts = validToken.split('.');
      const tamperedPayload = Buffer.from(
        JSON.stringify({
          license_id: 'LIC-PRO-TAMPER',
          tier: 'enterprise',
          max_nodes: -1,
          expires_at: new Date(Date.now() + 999 * DAY_MS).toISOString(),
          machine_hash: null
        })
      ).toString('base64url');
      const tamperedToken = `NX1.${tamperedPayload}.${parts[2]}`;

      const check = licenseEngine.parseAndVerifyToken(tamperedToken);
      expect(check.valid).toBe(false);
      expect(check.reason).toBe('INVALID_SIGNATURE');
      await expect(licenseEngine.activateLicense(tamperedToken)).rejects.toThrow(/signature verification failed/i);

      // HTTP API returns clean customer-friendly 400 for malformed/short signatures & tampered tokens
      const shortSigRes = await request(app)
        .post('/api/license/activate')
        .set(superadminHeader)
        .send({ licenseKey: 'NX1.not-valid-base64.short' });
      expect(shortSigRes.status).toBe(400);
      expect(shortSigRes.body.error).toBe(
        'Invalid license key format or signature. Please verify you copied the entire key and try again.'
      );

      const tamperedHttpRes = await request(app)
        .post('/api/license/activate')
        .set(superadminHeader)
        .send({ licenseKey: tamperedToken });
      expect(tamperedHttpRes.status).toBe(400);
      expect(tamperedHttpRes.body.error).toBe(
        'Invalid license key format or signature. Please verify you copied the entire key and try again.'
      );

      // Mismatched machine_hash
      const wrongHostToken = signToken({
        license_id: 'LIC-PRO-OTHER',
        tier: 'pro',
        max_nodes: 1,
        issued_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 90 * DAY_MS).toISOString(),
        offline_grace_days: 14,
        air_gapped: false,
        machine_hash: '0'.repeat(64)
      });

      await expect(licenseEngine.activateLicense(wrongHostToken)).rejects.toThrow(/different server machine fingerprint/i);
    });
  });

  describe('Grace Period, Expiration & Clock-Rollback Guard', () => {
    test('Transitions to grace_period within offline_grace_days and expired past grace window', () => {
      const machineHash = licenseEngine.getMachineHash();
      const expired3DaysAgo = new Date(Date.now() - 3 * DAY_MS).toISOString();
      const tokenInGrace = signToken({
        license_id: 'LIC-GRACE-1',
        tier: 'pro',
        max_nodes: 1,
        issued_at: new Date(Date.now() - 368 * DAY_MS).toISOString(),
        expires_at: expired3DaysAgo,
        offline_grace_days: 14,
        air_gapped: false,
        machine_hash: machineHash
      });

      resetLicenseRow({ licenseToken: tokenInGrace, cachedStatus: 'licensed_active' });
      const graceStatus = licenseEngine.getLicenseStatus();
      expect(graceStatus.state).toBe('grace_period');
      expect(graceStatus.daysRemaining).toBeGreaterThanOrEqual(10);
      expect(graceStatus.daysRemaining).toBeLessThanOrEqual(12);
      expect(graceStatus.features.length).toBeGreaterThan(0);

      // Move clock 20 days past expiration (beyond 14-day grace)
      const pastGraceMs = Date.now() + 18 * DAY_MS;
      const expiredStatus = licenseEngine.getLicenseStatus({ nowMs: pastGraceMs });
      expect(expiredStatus.state).toBe('expired');
      expect(expiredStatus.daysRemaining).toBe(0);
      expect(expiredStatus.features).toEqual([]);
    });

    test('Flags clockTamper when system clock rolls backward by more than 24 hours', () => {
      const machineHash = licenseEngine.getMachineHash();
      const activeToken = signToken({
        license_id: 'LIC-CLOCK-1',
        tier: 'pro',
        max_nodes: 1,
        issued_at: new Date(Date.now() - 10 * DAY_MS).toISOString(),
        expires_at: new Date(Date.now() + 90 * DAY_MS).toISOString(),
        offline_grace_days: 14,
        air_gapped: false,
        machine_hash: machineHash
      });

      // Set last_verified_at to 3 days in the future to simulate clock jumping backward >24h
      const futureVerified = new Date(Date.now() + 3 * DAY_MS).toISOString();
      resetLicenseRow({ licenseToken: activeToken, lastVerifiedAt: futureVerified, cachedStatus: 'licensed_active' });

      const status = licenseEngine.getLicenseStatus();
      expect(status.clockTamper).toBe(true);
      expect(status.state).toBe('grace_period');
    });
  });

  describe('Zero-Disruption Soft-Gating Middleware (HTTP 402 vs Ungated Core Ops)', () => {
    test('Returns HTTP 402 on mutating Pro/Agency routes when expired while keeping core & restore routes ungated', async () => {
      // Force expired trial state
      resetLicenseRow({ trialStartedAt: new Date(Date.now() - 20 * DAY_MS).toISOString() });

      // Mutating gated endpoints must return 402 Payment Required
      const jobRes = await request(app)
        .post('/api/backups/jobs')
        .set(superadminHeader)
        .send({ name: 'Blocked Job', cronSchedule: '0 3 * * *', targetPaths: ['/tmp'], retentionLimit: 5 });
      expect(jobRes.status).toBe(402);
      expect(jobRes.body.error).toBe('LICENSE_EXPIRED');

      const s3Res = await request(app)
        .post('/api/backups/s3')
        .set(superadminHeader)
        .send({ provider: 'r2', bucket: 'test', accessKey: 'a', secretKey: 'b', region: 'auto' });
      expect(s3Res.status).toBe(402);
      expect(s3Res.body.error).toBe('LICENSE_EXPIRED');

      const vhostRes = await request(app)
        .post('/api/vhosts')
        .set(superadminHeader)
        .send({ domain: 'blocked.example.com', type: 'proxy', target: 'http://127.0.0.1:9000' });
      expect(vhostRes.status).toBe(402);
      expect(vhostRes.body.error).toBe('LICENSE_EXPIRED');

      const userRes = await request(app)
        .post('/api/users')
        .set(superadminHeader)
        .send({ username: 'blocked_user', password: 'StrongPassword123!', role: 'operator' });
      expect(userRes.status).toBe(402);
      expect(userRes.body.error).toBe('LICENSE_EXPIRED');

      // Golden Rule: Core, Health, Read-Only, Audit Viewing, and Restore endpoints MUST NOT return 402
      const healthRes = await request(app).get('/health');
      expect(healthRes.status).toBe(200);

      const statusRes = await request(app).get('/api/license/status').set(superadminHeader);
      expect(statusRes.status).toBe(200);
      expect(statusRes.body.state).toBe('expired');

      const backupsListRes = await request(app).get('/api/backups').set(superadminHeader);
      expect(backupsListRes.status).toBe(200);

      const auditRes = await request(app).get('/api/audit/logs').set(superadminHeader);
      expect(auditRes.status).toBe(200);

      // Restore route is ungated (returns 400/404 for nonexistent file, NEVER 402)
      const restoreRes = await request(app)
        .post('/api/backups/nonexistent.tar.zst.enc/restore')
        .set(superadminHeader)
        .send({ destinationPath: '/tmp/restore_check' });
      expect(restoreRes.status).not.toBe(402);
    });

    test('Enforces feature-level gating via requireLicense(feature)', async () => {
      const machineHash = licenseEngine.getMachineHash();
      const proToken = signToken({
        license_id: 'LIC-PRO-FEAT',
        tier: 'pro',
        max_nodes: 1,
        issued_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 60 * DAY_MS).toISOString(),
        offline_grace_days: 14,
        air_gapped: false,
        machine_hash: machineHash,
        features: ['s3_sync', 'rbac']
      });
      await licenseEngine.activateLicense(proToken);

      const allowedMw = licenseEngine.requireLicense('s3_sync');
      const blockedMw = licenseEngine.requireLicense('whitelabel');

      const nextAllowed = jest.fn();
      allowedMw({}, { status: jest.fn().mockReturnThis(), json: jest.fn() }, nextAllowed);
      expect(nextAllowed).toHaveBeenCalledTimes(1);

      const nextBlocked = jest.fn();
      const mockRes = { status: jest.fn().mockReturnThis(), json: jest.fn() };
      blockedMw({}, mockRes, nextBlocked);
      expect(nextBlocked).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(402);
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'LICENSE_FEATURE_REQUIRED', feature: 'whitelabel' }));
    });
  });

  describe('REST API RBAC & SHA-256 Audit Ledger', () => {
    test('Viewer can read /api/license/status but is forbidden (403) from mutations', async () => {
      const viewerHeader = makeRoleHeader('viewer');

      const getRes = await request(app).get('/api/license/status').set(viewerHeader);
      expect(getRes.status).toBe(200);
      expect(getRes.body.success).toBe(true);

      const actRes = await request(app)
        .post('/api/license/activate')
        .set(viewerHeader)
        .send({ licenseKey: 'NX1.abc.def' });
      expect(actRes.status).toBe(403);

      const refRes = await request(app).post('/api/license/refresh').set(viewerHeader);
      expect(refRes.status).toBe(403);

      const delRes = await request(app).delete('/api/license').set(viewerHeader);
      expect(delRes.status).toBe(403);
    });

    test('SuperAdmin activate, refresh, and deactivate endpoints persist state and chain audit events', async () => {
      const machineHash = licenseEngine.getMachineHash();
      const token = signToken({
        license_id: 'LIC-API-100',
        tier: 'agency',
        max_nodes: 5,
        issued_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 365 * DAY_MS).toISOString(),
        offline_grace_days: 14,
        air_gapped: false,
        machine_hash: machineHash,
        features: ['s3_sync', 'gdrive_sync', 'rbac', 'audit_ledger', 'whitelabel']
      });

      const actRes = await request(app)
        .post('/api/license/activate')
        .set(superadminHeader)
        .send({ licenseKey: token });
      expect(actRes.status).toBe(200);
      expect(actRes.body.success).toBe(true);
      expect(actRes.body.state).toBe('licensed_active');
      expect(actRes.body.tier).toBe('agency');
      expect(actRes.body.licenseId).toBe('LIC-API-100');

      const refRes = await request(app)
        .post('/api/license/refresh')
        .set(superadminHeader);
      expect(refRes.status).toBe(200);
      expect(refRes.body.state).toBe('licensed_active');

      const delRes = await request(app)
        .delete('/api/license')
        .set(superadminHeader);
      expect(delRes.status).toBe(200);
      expect(delRes.body.deactivated).toBe(true);
      expect(delRes.body.licenseId).toBeNull();
      expect(delRes.body.state).toBe('trial_active');

      // Verify cryptographic audit log entries
      const chain = auditLogger.verifyAuditChain();
      expect(chain.valid).toBe(true);

      const logs = auditLogger.getAuditLogs({ limit: 30 }).logs;
      const actions = logs.map((l) => l.action);
      expect(actions).toContain('LICENSE_ACTIVATE');
      expect(actions).toContain('LICENSE_DEACTIVATE');
    });
  });
});
