const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DAY_MS = 24 * 60 * 60 * 1000;
const TRIAL_DAYS = 14;
const DEFAULT_OFFLINE_GRACE_DAYS = 14;
const CLOCK_ROLLBACK_THRESHOLD_MS = 24 * 60 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;

const VALID_TIERS = new Set(['pro', 'agency', 'enterprise']);

const FRIENDLY_INVALID_TOKEN_MESSAGE =
  'Invalid license key format or signature. Please verify you copied the entire key and try again.';

const TOKEN_FORMAT_OR_SIG_REASONS = new Set([
  'MALFORMED_TOKEN',
  'INVALID_SIGNATURE',
  'MALFORMED_PAYLOAD',
  'INVALID_TIER',
  'MISSING_LICENSE_ID',
  'INVALID_EXPIRY'
]);

const DEFAULT_TIER_FEATURES = {
  trial: ['s3_sync', 'gdrive_sync', 'rbac', 'audit_ledger', 'whitelabel'],
  pro: ['s3_sync', 'gdrive_sync', 'rbac', 'audit_ledger'],
  agency: ['s3_sync', 'gdrive_sync', 'rbac', 'audit_ledger', 'whitelabel'],
  enterprise: ['s3_sync', 'gdrive_sync', 'rbac', 'audit_ledger', 'whitelabel']
};

// Embedded Ed25519 SPKI public key (overridable via LICENSE_PUBLIC_KEY env var)
const DEFAULT_PUBLIC_KEY = [
  '-----BEGIN PUBLIC KEY-----',
  'MCowBQYDK2VwAyEA68EYCb4Ksmz6FKU7F6gsoVKkczVfabGoRuS9vOe6hmo=',
  '-----END PUBLIC KEY-----'
].join('\n');

const dbPath = process.env.METRICS_DB_PATH || path.join(__dirname, 'metrics.db');
let db = new DatabaseSync(dbPath);
let heartbeatTimer = null;

let selectStateStmt;
let insertInitialStateStmt;
let updateTokenStmt;
let updateVerifiedStmt;
let updateHeartbeatStmt;
let updateCachedStatusStmt;
let updateTrialStartedStmt;
let clearTokenStmt;

/**
 * Return active Ed25519 verification key (supports LICENSE_PUBLIC_KEY env override for tests/custom builds)
 */
function getPublicKeyPem() {
  const override = (process.env.LICENSE_PUBLIC_KEY || '').trim();
  if (override) {
    return override.replace(/\\n/g, '\n');
  }
  return DEFAULT_PUBLIC_KEY;
}

/**
 * Compute deterministic 64-char SHA-256 machine fingerprint
 * Fallback chain: /etc/machine-id -> /var/lib/dbus/machine-id -> /sys/class/dmi/id/product_uuid -> hostname + primary MAC
 */
function getMachineHash() {
  let rawId = '';

  const candidateFiles = [
    '/etc/machine-id',
    '/var/lib/dbus/machine-id',
    '/sys/class/dmi/id/product_uuid'
  ];

  for (const filePath of candidateFiles) {
    try {
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf8').trim();
        if (content) {
          rawId = content;
          break;
        }
      }
    } catch {
      // Try next fallback
    }
  }

  if (!rawId) {
    let primaryMac = '00:00:00:00:00:00';
    try {
      const ifaces = os.networkInterfaces();
      const names = Object.keys(ifaces).sort();
      for (const name of names) {
        const entries = ifaces[name] || [];
        const nonLoopback = entries.find(
          (e) => !e.internal && e.mac && e.mac !== '00:00:00:00:00:00'
        );
        if (nonLoopback) {
          primaryMac = nonLoopback.mac.toLowerCase();
          break;
        }
      }
    } catch {
      // Keep zero MAC fallback
    }
    rawId = `${os.hostname()}:${primaryMac}`;
  }

  return crypto
    .createHash('sha256')
    .update(`nexuscontrol-v1:${rawId}`)
    .digest('hex');
}

/**
 * Parse and cryptographically verify an NX1 signed Ed25519 license token:
 * NX1.<base64url(JSON payload)>.<base64url(64-byte Ed25519 signature)>
 */
function parseAndVerifyToken(token, publicKeyOverride = null) {
  if (!token || typeof token !== 'string') {
    return { valid: false, reason: 'EMPTY_TOKEN', message: 'License token is empty.' };
  }

  const trimmed = token.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== 'NX1' || !parts[1] || !parts[2]) {
    return {
      valid: false,
      reason: 'MALFORMED_TOKEN',
      message: 'Invalid NX1 license token format. Expected NX1.<payload>.<signature>.'
    };
  }

  const [, payloadB64, sigB64] = parts;

  let sigBuf;
  try {
    sigBuf = Buffer.from(sigB64, 'base64url');
    if (sigBuf.length !== 64) {
      return {
        valid: false,
        reason: 'INVALID_SIGNATURE',
        message: 'Ed25519 signature must be 64 bytes.'
      };
    }
  } catch {
    return { valid: false, reason: 'INVALID_SIGNATURE', message: 'Signature encoding is invalid.' };
  }

  const pubKeyPem = publicKeyOverride || getPublicKeyPem();
  let signatureValid = false;
  try {
    signatureValid = crypto.verify(
      null,
      Buffer.from(payloadB64, 'utf8'),
      pubKeyPem,
      sigBuf
    );
  } catch (err) {
    return {
      valid: false,
      reason: 'INVALID_SIGNATURE',
      message: `Signature verification failed: ${err.message}`
    };
  }

  if (!signatureValid) {
    return {
      valid: false,
      reason: 'INVALID_SIGNATURE',
      message: 'License signature verification failed (tampered or untrusted key).'
    };
  }

  let payload;
  try {
    const rawJson = Buffer.from(payloadB64, 'base64url').toString('utf8');
    payload = JSON.parse(rawJson);
  } catch {
    return {
      valid: false,
      reason: 'MALFORMED_PAYLOAD',
      message: 'License payload is not valid JSON.'
    };
  }

  if (!payload || typeof payload !== 'object') {
    return { valid: false, reason: 'MALFORMED_PAYLOAD', message: 'License payload is invalid.' };
  }

  const tier = String(payload.tier || '').toLowerCase();
  if (!VALID_TIERS.has(tier)) {
    return {
      valid: false,
      reason: 'INVALID_TIER',
      message: `Unsupported license tier '${payload.tier}'. Expected pro, agency, or enterprise.`
    };
  }

  if (!payload.license_id || typeof payload.license_id !== 'string') {
    return { valid: false, reason: 'MISSING_LICENSE_ID', message: 'License payload missing license_id.' };
  }

  const expiresMs = Date.parse(payload.expires_at);
  if (!Number.isFinite(expiresMs)) {
    return { valid: false, reason: 'INVALID_EXPIRY', message: 'License payload has invalid expires_at timestamp.' };
  }

  const maxNodesDefault = tier === 'pro' ? 1 : tier === 'agency' ? 5 : -1;
  const maxNodes = Number.isInteger(payload.max_nodes) ? payload.max_nodes : maxNodesDefault;
  const offlineGraceDays =
    Number.isFinite(Number(payload.offline_grace_days)) && Number(payload.offline_grace_days) >= 0
      ? Number(payload.offline_grace_days)
      : DEFAULT_OFFLINE_GRACE_DAYS;
  const airGapped = Boolean(payload.air_gapped);
  const machineHash = payload.machine_hash ? String(payload.machine_hash).trim().toLowerCase() : null;
  const features = Array.isArray(payload.features)
    ? payload.features.map((f) => String(f))
    : [...DEFAULT_TIER_FEATURES[tier]];

  return {
    valid: true,
    payload: {
      license_id: payload.license_id,
      tier,
      max_nodes: maxNodes,
      issued_at: payload.issued_at || null,
      expires_at: new Date(expiresMs).toISOString(),
      offline_grace_days: offlineGraceDays,
      air_gapped: airGapped,
      machine_hash: machineHash,
      features
    }
  };
}

/**
 * Safely persist or clear LICENSE_KEY in backend/.env (skipped during Jest tests)
 */
function syncEnvLicenseKey(licenseKey) {
  if (process.env.NODE_ENV === 'test') return;

  const envPath = path.join(__dirname, '.env');
  try {
    if (!fs.existsSync(envPath)) return;
    let content = fs.readFileSync(envPath, 'utf8');
    const serialized = licenseKey ? `LICENSE_KEY="${String(licenseKey).replace(/["\\]/g, '\\$&')}"` : 'LICENSE_KEY=""';

    if (/^LICENSE_KEY=/m.test(content)) {
      content = content.replace(/^LICENSE_KEY=.*$/m, serialized);
    } else {
      content = content.trimEnd() + `\n${serialized}\n`;
    }

    fs.writeFileSync(envPath, content, { mode: 0o600 });
  } catch (err) {
    console.warn('[LicenseEngine] Unable to update LICENSE_KEY in .env:', err.message);
  }
}

function ensureSingletonRow() {
  const existing = selectStateStmt.get();
  if (existing) return existing;

  const nowIso = new Date().toISOString();
  const machineHash = getMachineHash();

  insertInitialStateStmt.run(
    null,
    machineHash,
    nowIso,
    nowIso,
    null,
    'trial_active',
    nowIso
  );

  return selectStateStmt.get();
}

function initDb(databaseInstance) {
  if (databaseInstance) {
    db = databaseInstance;
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS license_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      license_token TEXT,
      machine_hash TEXT,
      trial_started_at TEXT,
      last_verified_at TEXT,
      last_heartbeat_at TEXT,
      cached_status TEXT,
      updated_at TEXT
    );
  `);

  selectStateStmt = db.prepare('SELECT * FROM license_state WHERE id = 1');

  insertInitialStateStmt = db.prepare(`
    INSERT OR IGNORE INTO license_state (
      id, license_token, machine_hash, trial_started_at,
      last_verified_at, last_heartbeat_at, cached_status, updated_at
    )
    VALUES (1, ?, ?, ?, ?, ?, ?, ?)
  `);

  updateTokenStmt = db.prepare(`
    UPDATE license_state
    SET license_token = ?, machine_hash = ?, last_verified_at = ?, last_heartbeat_at = ?, cached_status = ?, updated_at = ?
    WHERE id = 1
  `);

  updateVerifiedStmt = db.prepare(`
    UPDATE license_state
    SET last_verified_at = ?, cached_status = ?, updated_at = ?
    WHERE id = 1
  `);

  updateHeartbeatStmt = db.prepare(`
    UPDATE license_state
    SET last_verified_at = ?, last_heartbeat_at = ?, cached_status = ?, updated_at = ?
    WHERE id = 1
  `);

  updateCachedStatusStmt = db.prepare(`
    UPDATE license_state
    SET cached_status = ?, updated_at = ?
    WHERE id = 1
  `);

  updateTrialStartedStmt = db.prepare(`
    UPDATE license_state
    SET trial_started_at = ?, updated_at = ?
    WHERE id = 1
  `);

  clearTokenStmt = db.prepare(`
    UPDATE license_state
    SET license_token = NULL, cached_status = NULL, updated_at = ?
    WHERE id = 1
  `);

  const row = ensureSingletonRow();

  // Auto-activate from LICENSE_KEY env var on first boot when no token is stored
  const envKey = (process.env.LICENSE_KEY || '').trim();
  if (envKey && !row.license_token && process.env.NODE_ENV !== 'test') {
    activateLicense(envKey).catch((err) => {
      console.warn('[LicenseEngine] Auto-activation from LICENSE_KEY failed:', err.message);
    });
  } else if (!row.license_token && process.env.NODE_ENV !== 'test') {
    syncTrialWithServer().catch(() => {});
  }
}

initDb();

/**
 * Evaluate current license state machine cleanly
 */
function getLicenseStatus(options = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const row = ensureSingletonRow();
  const currentMachineHash = getMachineHash();

  const lastVerifiedMs = row.last_verified_at ? Date.parse(row.last_verified_at) : null;
  const clockTamper = Boolean(
    Number.isFinite(lastVerifiedMs) && nowMs < lastVerifiedMs - CLOCK_ROLLBACK_THRESHOLD_MS
  );

  // Case 1: No license token stored -> evaluate 14-day free trial
  if (!row.license_token) {
    const trialStartMs = row.trial_started_at ? Date.parse(row.trial_started_at) : nowMs;
    const trialEndMs = trialStartMs + TRIAL_DAYS * DAY_MS;
    const remainingMs = trialEndMs - nowMs;

    let state;
    let daysRemaining;

    if (clockTamper) {
      state = 'expired';
      daysRemaining = 0;
    } else if (remainingMs > 0) {
      state = 'trial_active';
      daysRemaining = Math.max(1, Math.min(TRIAL_DAYS, Math.ceil(remainingMs / DAY_MS)));
    } else {
      state = 'expired';
      daysRemaining = 0;
    }

    // Advance monotonic last_verified_at only when clock has not jumped backward
    if (!clockTamper && (!Number.isFinite(lastVerifiedMs) || nowMs > lastVerifiedMs)) {
      const nowIso = new Date(nowMs).toISOString();
      updateVerifiedStmt.run(nowIso, state, nowIso);
    }

    return {
      state,
      tier: 'trial',
      licenseId: null,
      maxNodes: 1,
      daysRemaining,
      expiresAt: new Date(trialEndMs).toISOString(),
      machineHash: currentMachineHash,
      features: state === 'trial_active' ? [...DEFAULT_TIER_FEATURES.trial] : [],
      airGapped: false,
      clockTamper,
      lastVerifiedAt: row.last_verified_at || null
    };
  }

  // Case 2: Signed NX1 token stored -> verify cryptographically offline
  const verification = parseAndVerifyToken(row.license_token);
  if (!verification.valid) {
    return {
      state: 'expired',
      tier: 'unlicensed',
      licenseId: null,
      maxNodes: 0,
      daysRemaining: 0,
      expiresAt: null,
      machineHash: currentMachineHash,
      features: [],
      airGapped: false,
      clockTamper,
      lastVerifiedAt: row.last_verified_at || null,
      errorReason: verification.reason
    };
  }

  const payload = verification.payload;

  // Check revocation cached from license server
  if (row.cached_status === 'revoked') {
    return {
      state: 'expired',
      tier: payload.tier,
      licenseId: payload.license_id,
      maxNodes: payload.max_nodes,
      daysRemaining: 0,
      expiresAt: payload.expires_at,
      machineHash: currentMachineHash,
      features: [],
      airGapped: payload.air_gapped,
      clockTamper,
      lastVerifiedAt: row.last_verified_at || null,
      errorReason: 'REVOKED'
    };
  }

  // Validate machine binding (null machine_hash is allowed for Enterprise wildcard tokens)
  if (payload.machine_hash && payload.machine_hash !== currentMachineHash) {
    return {
      state: 'expired',
      tier: payload.tier,
      licenseId: payload.license_id,
      maxNodes: payload.max_nodes,
      daysRemaining: 0,
      expiresAt: payload.expires_at,
      machineHash: currentMachineHash,
      features: [],
      airGapped: payload.air_gapped,
      clockTamper,
      lastVerifiedAt: row.last_verified_at || null,
      errorReason: 'MACHINE_MISMATCH'
    };
  }

  const expiresMs = Date.parse(payload.expires_at);
  const graceEndMs = expiresMs + payload.offline_grace_days * DAY_MS;

  let state;
  let daysRemaining;

  if (clockTamper) {
    // Clock rollback detected (>24h backward): require online heartbeat re-sync
    state = 'grace_period';
    daysRemaining = Math.max(0, Math.ceil((graceEndMs - nowMs) / DAY_MS));
  } else if (nowMs < expiresMs) {
    // Active license — unless an online heartbeat recently failed within grace
    if (row.cached_status === 'grace_period') {
      state = 'grace_period';
    } else {
      state = 'licensed_active';
    }
    daysRemaining = Math.max(1, Math.ceil((expiresMs - nowMs) / DAY_MS));
  } else if (nowMs <= graceEndMs && payload.offline_grace_days > 0) {
    state = 'grace_period';
    daysRemaining = Math.max(1, Math.ceil((graceEndMs - nowMs) / DAY_MS));
  } else {
    state = 'expired';
    daysRemaining = 0;
  }

  if (!clockTamper && (!Number.isFinite(lastVerifiedMs) || nowMs > lastVerifiedMs)) {
    const nowIso = new Date(nowMs).toISOString();
    const persistedStatus = row.cached_status === 'grace_period' && nowMs < expiresMs ? 'grace_period' : state;
    updateVerifiedStmt.run(nowIso, persistedStatus, nowIso);
  }

  const effectiveFeatures = state === 'expired' ? [] : payload.features;

  return {
    state,
    tier: payload.tier,
    licenseId: payload.license_id,
    maxNodes: payload.max_nodes,
    daysRemaining,
    expiresAt: payload.expires_at,
    machineHash: currentMachineHash,
    features: effectiveFeatures,
    airGapped: payload.air_gapped,
    clockTamper,
    lastVerifiedAt: row.last_verified_at || null
  };
}

/**
 * Activate a license using either a full offline NX1.* token or a short activation key via LICENSE_SERVER_URL
 */
async function activateLicense(licenseKeyInput) {
  const rawKey = String(licenseKeyInput || '').trim();
  if (!rawKey) {
    const err = new Error('License key or signed NX1 token is required.');
    err.status = 400;
    throw err;
  }

  const currentMachineHash = getMachineHash();
  let finalToken = rawKey;
  let heartbeatIso = null;

  if (!rawKey.startsWith('NX1.')) {
    const serverUrl = (process.env.LICENSE_SERVER_URL || '').trim().replace(/\/+$/, '');
    if (!serverUrl) {
      const err = new Error(
        'Short activation keys require LICENSE_SERVER_URL to be configured, or provide a full offline NX1.* signed token.'
      );
      err.status = 400;
      throw err;
    }

    let response;
    try {
      response = await fetch(`${serverUrl}/api/v1/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          licenseKey: rawKey,
          machineHash: currentMachineHash
        }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
      });
    } catch (netErr) {
      const err = new Error(`Unable to reach license server: ${netErr.message}`);
      err.status = 502;
      throw err;
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.token) {
      const err = new Error(data.error || data.message || `License activation failed (HTTP ${response.status}).`);
      err.status = response.status >= 400 && response.status < 500 ? response.status : 400;
      throw err;
    }

    finalToken = String(data.token).trim();
    heartbeatIso = new Date().toISOString();
  }

  // Always verify Ed25519 signature locally before persisting
  const verification = parseAndVerifyToken(finalToken);
  if (!verification.valid) {
    const err = new Error(verification.message || FRIENDLY_INVALID_TOKEN_MESSAGE);
    err.status = 400;
    err.code = verification.reason || 'INVALID_SIGNATURE';
    if (TOKEN_FORMAT_OR_SIG_REASONS.has(verification.reason)) {
      err.publicMessage = FRIENDLY_INVALID_TOKEN_MESSAGE;
    }
    throw err;
  }

  const { payload } = verification;

  // Reject tokens bound to a different server
  if (payload.machine_hash && payload.machine_hash !== currentMachineHash) {
    const err = new Error(
      'This license token is bound to a different server machine fingerprint. Generate a key for this host or deactivate the previous host first.'
    );
    err.status = 403;
    throw err;
  }

  const nowMs = Date.now();
  const expiresMs = Date.parse(payload.expires_at);
  const graceEndMs = expiresMs + payload.offline_grace_days * DAY_MS;
  if (nowMs > graceEndMs) {
    const err = new Error(`This license expired on ${payload.expires_at} and is past its offline grace window.`);
    err.status = 400;
    throw err;
  }

  const nowIso = new Date(nowMs).toISOString();
  const computedState = nowMs < expiresMs ? 'licensed_active' : 'grace_period';

  ensureSingletonRow();
  updateTokenStmt.run(
    finalToken,
    currentMachineHash,
    nowIso,
    heartbeatIso,
    computedState,
    nowIso
  );

  syncEnvLicenseKey(finalToken);

  return getLicenseStatus({ nowMs });
}

/**
 * Sync 14-day trial start timestamp with remote license server to prevent local DB reset tampering.
 * Fails silently when offline/air-gapped without crashing or blocking startup.
 */
async function syncTrialWithServer() {
  const row = ensureSingletonRow();
  if (row.license_token) {
    return { synced: false, updated: false, reason: 'licensed' };
  }

  const serverUrl = (process.env.LICENSE_SERVER_URL || '').trim().replace(/\/+$/, '');
  if (!serverUrl) {
    return { synced: false, updated: false, reason: 'no_server_url' };
  }

  try {
    const currentMachineHash = getMachineHash();
    const response = await fetch(`${serverUrl}/v1/trial/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ machineHash: currentMachineHash }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });

    if (response.status !== 200) {
      return { synced: false, updated: false, status: response.status };
    }

    const data = await response.json().catch(() => null);
    const trialStartedAt = data && typeof data.trialStartedAt === 'string' ? data.trialStartedAt.trim() : '';
    const serverStartMs = Date.parse(trialStartedAt);
    const localStartMs = row.trial_started_at ? Date.parse(row.trial_started_at) : NaN;

    if (Number.isFinite(serverStartMs) && (!Number.isFinite(localStartMs) || serverStartMs < localStartMs)) {
      const nowIso = new Date().toISOString();
      updateTrialStartedStmt.run(trialStartedAt, nowIso);
      return { synced: true, updated: true, trialStartedAt };
    }

    return { synced: true, updated: false, trialStartedAt: row.trial_started_at };
  } catch {
    // Offline or air-gapped VPS: silently keep local trial_started_at
    return { synced: false, updated: false };
  }
}

/**
 * Refresh license status via local Ed25519 verification + optional online heartbeat
 */
async function refreshLicense() {
  const row = ensureSingletonRow();
  const currentMachineHash = getMachineHash();

  if (!row.license_token) {
    await syncTrialWithServer();
    return getLicenseStatus();
  }

  const verification = parseAndVerifyToken(row.license_token);
  if (!verification.valid) {
    return getLicenseStatus();
  }

  const { payload } = verification;
  const serverUrl = (process.env.LICENSE_SERVER_URL || '').trim().replace(/\/+$/, '');

  // Air-gapped licenses or hosts without LICENSE_SERVER_URL verify purely offline
  if (payload.air_gapped || !serverUrl) {
    const status = getLicenseStatus();
    if (!status.clockTamper) {
      const nowIso = new Date().toISOString();
      updateVerifiedStmt.run(nowIso, status.state, nowIso);
    }
    return getLicenseStatus();
  }

  // Online heartbeat (5s timeout, graceful fallback to grace_period)
  try {
    const response = await fetch(`${serverUrl}/api/v1/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        licenseId: payload.license_id,
        machineHash: currentMachineHash
      }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });

    const data = await response.json().catch(() => ({}));
    const nowIso = new Date().toISOString();

    if (response.status === 403 || data.revoked === true) {
      updateCachedStatusStmt.run('revoked', nowIso);
      return getLicenseStatus();
    }

    if (!response.ok) {
      throw new Error(data.error || `Heartbeat returned HTTP ${response.status}`);
    }

    if (data.token) {
      const refreshed = parseAndVerifyToken(data.token);
      if (refreshed.valid) {
        updateTokenStmt.run(
          String(data.token).trim(),
          currentMachineHash,
          nowIso,
          nowIso,
          'licensed_active',
          nowIso
        );
        syncEnvLicenseKey(String(data.token).trim());
        return getLicenseStatus();
      }
    }

    // Heartbeat succeeded: clear clockTamper & grace warning by stamping verified & heartbeat timestamps
    updateHeartbeatStmt.run(nowIso, nowIso, 'licensed_active', nowIso);
    return getLicenseStatus();
  } catch (err) {
    console.warn('[LicenseEngine] Online heartbeat unreachable, falling back to offline grace:', err.message);
    const nowIso = new Date().toISOString();
    updateCachedStatusStmt.run('grace_period', nowIso);
    return getLicenseStatus();
  }
}

/**
 * Deactivate this host's license (notifies license server to release seat when configured)
 */
async function deactivateLicense() {
  const row = ensureSingletonRow();
  const currentMachineHash = getMachineHash();
  const serverUrl = (process.env.LICENSE_SERVER_URL || '').trim().replace(/\/+$/, '');

  let remoteReleased = false;
  if (row.license_token && serverUrl) {
    const verification = parseAndVerifyToken(row.license_token);
    if (verification.valid && !verification.payload.air_gapped) {
      try {
        const res = await fetch(`${serverUrl}/api/v1/deactivate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            licenseId: verification.payload.license_id,
            machineHash: currentMachineHash
          }),
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
        });
        remoteReleased = res.ok;
      } catch (err) {
        console.warn('[LicenseEngine] Remote seat release failed (continuing local deactivation):', err.message);
      }
    }
  }

  const nowIso = new Date().toISOString();
  clearTokenStmt.run(nowIso);
  syncEnvLicenseKey('');

  return {
    deactivated: true,
    remoteReleased,
    status: getLicenseStatus()
  };
}

/**
 * Zero-disruption soft-gating Express middleware.
 * Allows trial_active, licensed_active, and grace_period.
 * Returns HTTP 402 Payment Required only when expired (or when a specific feature is excluded from tier).
 */
function requireLicense(feature = null) {
  return (req, res, next) => {
    const status = getLicenseStatus();

    if (status.state === 'expired') {
      return res.status(402).json({
        error: 'LICENSE_EXPIRED',
        state: status.state,
        tier: status.tier,
        message:
          'Your NexusControl trial or license has expired. Activate a license under Settings → License & Billing to unlock configuration changes. Live services and backup restores remain unaffected.'
      });
    }

    if (feature && status.state !== 'trial_active') {
      const features = Array.isArray(status.features) ? status.features : [];
      if (!features.includes(feature)) {
        return res.status(402).json({
          error: 'LICENSE_FEATURE_REQUIRED',
          feature,
          tier: status.tier,
          message: `The '${feature}' feature is not included in your current '${status.tier}' license tier.`
        });
      }
    }

    req.licenseStatus = status;
    return next();
  };
}

/**
 * Start 24-hour background license heartbeat timer
 */
function startHeartbeatTimer() {
  stopHeartbeatTimer();
  heartbeatTimer = setInterval(() => {
    refreshLicense().catch((err) => {
      console.warn('[LicenseEngine] Background heartbeat error:', err.message);
    });
  }, HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref?.();
}

function stopHeartbeatTimer() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

module.exports = {
  DEFAULT_PUBLIC_KEY,
  DEFAULT_TIER_FEATURES,
  FRIENDLY_INVALID_TOKEN_MESSAGE,
  initDb,
  getPublicKeyPem,
  getMachineHash,
  parseAndVerifyToken,
  getLicenseStatus,
  syncTrialWithServer,
  activateLicense,
  refreshLicense,
  deactivateLicense,
  requireLicense,
  startHeartbeatTimer,
  stopHeartbeatTimer,
  _getDb: () => db
};
