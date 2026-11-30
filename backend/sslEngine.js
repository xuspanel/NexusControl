const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const util = require('node:util');

const execFileAsync = (...args) => util.promisify(childProcess.execFile)(...args);
const vhostEngine = require('./vhostEngine');

const LETSENCRYPT_LIVE_DIR = process.env.LETSENCRYPT_LIVE_DIR || '/etc/letsencrypt/live';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Module-level in-memory lock for Certbot operations
let certbotBusy = false;

function isCertbotBusy() {
  return certbotBusy;
}

/**
 * Validate email address format strictly
 */
function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (trimmed.length > 254) return false;
  // Disallow shell characters
  if (/[;&`$|\s<>\\]/.test(trimmed)) return false;
  return EMAIL_REGEX.test(trimmed);
}

/**
 * 1. Check Certbot installation and auto-renewal timer / cron status
 */
async function checkCertbotStatus() {
  let isInstalled = false;
  let version = null;
  let autoRenewActive = false;

  // Check if certbot binary exists
  try {
    const { stdout } = await execFileAsync('command', ['-v', 'certbot'], { shell: true });
    if (stdout.trim()) {
      isInstalled = true;
    }
  } catch (_) {
    try {
      const { stdout } = await execFileAsync('which', ['certbot']);
      if (stdout.trim()) {
        isInstalled = true;
      }
    } catch (e) {
      isInstalled = false;
    }
  }

  if (isInstalled) {
    // Get version
    try {
      const { stdout } = await execFileAsync('certbot', ['--version']);
      const match = stdout.match(/certbot\s+([\d.]+)/i);
      version = match ? match[1] : stdout.trim();
    } catch (err) {
      version = 'unknown';
    }

    // Check systemd timer
    try {
      const { stdout } = await execFileAsync('systemctl', ['is-active', 'certbot.timer']);
      if (stdout.trim() === 'active') {
        autoRenewActive = true;
      }
    } catch (_) {
      // Fallback check: certbot-renew.timer
      try {
        const { stdout } = await execFileAsync('systemctl', ['is-active', 'certbot-renew.timer']);
        if (stdout.trim() === 'active') {
          autoRenewActive = true;
        }
      } catch (__) {
        // Fallback check: cron
        try {
          if (fs.existsSync('/etc/cron.d/certbot') || fs.existsSync('/etc/cron.daily/certbot')) {
            autoRenewActive = true;
          }
        } catch (___) {}
      }
    }
  }

  return {
    isInstalled,
    autoRenewActive,
    version,
    isBusy: certbotBusy
  };
}

/**
 * Helper to parse stdout from `certbot certificates`
 */
function parseCertificatesOutput(stdout) {
  if (!stdout || typeof stdout !== 'string') return [];

  const certificates = [];
  const certBlocks = stdout.split(/Certificate Name:\s+/i).slice(1);

  for (const block of certBlocks) {
    const lines = block.split('\n');
    const name = lines[0].trim();
    if (!name) continue;

    let serialNumber = null;
    let keyType = null;
    let domains = [];
    let expiryDate = null;
    let daysRemaining = 0;
    let certPath = null;
    let keyPath = null;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.startsWith('Serial Number:')) {
        serialNumber = line.replace('Serial Number:', '').trim();
      } else if (line.startsWith('Key Type:')) {
        keyType = line.replace('Key Type:', '').trim();
      } else if (line.startsWith('Domains:')) {
        domains = line.replace('Domains:', '').trim().split(/\s+/).filter(Boolean);
      } else if (line.startsWith('Expiry Date:')) {
        const expiryPart = line.replace('Expiry Date:', '').trim();
        // E.g.: "2027-02-18 05:12:52+00:00 (VALID: 79 days)"
        const match = expiryPart.match(/^([^(]+)(?:\((?:VALID:\s*(\d+)\s*days|INVALID:\s*EXPIRED)\))?/i);
        if (match) {
          const rawDateStr = match[1].trim();
          expiryDate = new Date(rawDateStr).toISOString();
          if (match[2] !== undefined) {
            daysRemaining = parseInt(match[2], 10);
          } else {
            const expTime = new Date(rawDateStr).getTime();
            daysRemaining = Math.max(0, Math.ceil((expTime - Date.now()) / (1000 * 60 * 60 * 24)));
          }
        } else {
          expiryDate = expiryPart;
        }
      } else if (line.startsWith('Certificate Path:')) {
        certPath = line.replace('Certificate Path:', '').trim();
      } else if (line.startsWith('Private Key Path:')) {
        keyPath = line.replace('Private Key Path:', '').trim();
      }
    }

    // Determine status: 'active', 'expiring_soon' (< 30 days), or 'expired'
    let status = 'active';
    if (daysRemaining <= 0) {
      status = 'expired';
    } else if (daysRemaining < 30) {
      status = 'expiring_soon';
    }

    certificates.push({
      name,
      serialNumber,
      keyType,
      domains: domains.length > 0 ? domains : [name],
      expiryDate,
      daysRemaining,
      certPath,
      keyPath,
      status
    });
  }

  return certificates;
}

/**
 * 2. Get structured certificate metadata from Certbot (with native X509 fallback)
 */
async function getCertificates() {
  try {
    const { stdout } = await execFileAsync('certbot', ['certificates'], { timeout: 30000 });
    const parsed = parseCertificatesOutput(stdout);
    if (parsed.length > 0) {
      return parsed;
    }
  } catch (err) {
    // If certbot fails or is uninstalled, fall back to native directory inspection
  }

  // Native fallback if certbot command fails or outputs nothing
  if (fs.existsSync(LETSENCRYPT_LIVE_DIR)) {
    try {
      const fallbackMap = vhostEngine.checkCertificates();
      const uniqueNames = new Set(Object.values(fallbackMap).map(c => c.certName));
      const fallbackList = [];

      for (const certName of uniqueNames) {
        const item = fallbackMap[certName];
        if (!item) continue;
        let status = 'active';
        if (item.daysRemaining <= 0 || item.isExpired) {
          status = 'expired';
        } else if (item.daysRemaining < 30) {
          status = 'expiring_soon';
        }
        fallbackList.push({
          name: item.certName,
          domains: item.domains || [item.certName],
          expiryDate: item.validTo ? new Date(item.validTo).toISOString() : null,
          daysRemaining: item.daysRemaining || 0,
          certPath: item.certPath,
          keyPath: path.join(LETSENCRYPT_LIVE_DIR, item.certName, 'privkey.pem'),
          status
        });
      }
      return fallbackList;
    } catch (_) {}
  }

  return [];
}

/**
 * 3. Provision a new Let's Encrypt certificate and wire Nginx SSL
 */
async function provisionCert(domain, email, options = {}) {
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!vhostEngine.isValidDomain(cleanDomain)) {
    throw new Error(`Invalid domain name format: "${cleanDomain}". Must adhere to RFC standards.`);
  }

  const cleanEmail = String(email || '').trim();
  if (!isValidEmail(cleanEmail)) {
    throw new Error(`A valid administrator email address is required for Let's Encrypt registration.`);
  }

  const status = await checkCertbotStatus();
  if (!status.isInstalled) {
    throw new Error('Certbot is not installed on this system. Please install certbot and python3-certbot-nginx.');
  }

  // Pre-flight DNS check (non-blocking if force is specified)
  if (!options.skipDnsCheck) {
    const dnsResult = await vhostEngine.verifyDnsRecord(cleanDomain);
    if (!dnsResult.matches && !options.force) {
      const err = new Error(dnsResult.warning || `DNS A-record for ${cleanDomain} does not point to this server.`);
      err.isDnsWarning = true;
      err.dnsCheck = dnsResult;
      throw err;
    }
  }

  if (certbotBusy) {
    const err = new Error('Another SSL operation is already in progress. Please wait for it to finish.');
    err.status = 409;
    err.isBusy = true;
    throw err;
  }
  certbotBusy = true;

  try {
    // Run Certbot certonly with Nginx authenticator
    const certbotArgs = [
      'certonly',
      '--nginx',
      '--non-interactive',
      '--agree-tos',
      '-m', cleanEmail,
      '-d', cleanDomain
    ];

    const { stdout } = await execFileAsync('certbot', certbotArgs, { timeout: 120000 });

    // Enable SSL in Nginx vHost and reload
    try {
      await vhostEngine.enableSsl(cleanDomain);
    } catch (vhostErr) {
      // If vHost doesn't exist, create a standard proxy vhost for it
      if (vhostErr.message && vhostErr.message.includes('does not exist')) {
        await vhostEngine.createOrUpdateVHost(cleanDomain, {
          type: 'proxy',
          target: 'http://127.0.0.1:8080',
          ssl: true
        });
      } else {
        throw vhostErr;
      }
    }

    await vhostEngine.reloadNginx();

    return {
      success: true,
      domain: cleanDomain,
      output: stdout,
      message: `SSL certificate successfully provisioned and HTTPS activated for ${cleanDomain}`
    };
  } catch (err) {
    if (err.isBusy || err.status === 409 || err.isDnsWarning) throw err;
    const details = err.stderr || err.stdout || err.message;
    const finalErr = new Error(`Certbot issuance failed for ${cleanDomain}:\n${details}`);
    if (err.code) finalErr.code = err.code;
    if (err.killed) finalErr.killed = err.killed;
    if (err.signal) finalErr.signal = err.signal;
    throw finalErr;
  } finally {
    certbotBusy = false;
  }
}

/**
 * Parse renewal stdout/stderr to determine whether certificates were renewed or skipped
 */
function parseRenewalOutcome(stdout, stderr, domain = null) {
  const combined = `${stdout || ''}\n${stderr || ''}`;
  const isSkipped =
    combined.includes('not yet due for renewal') ||
    combined.includes('No renewals were attempted') ||
    combined.includes('(skipped)');

  const isSuccess =
    combined.includes('Congratulations, all renewals succeeded') ||
    combined.includes('new certificate deployed') ||
    combined.includes('renewed:') ||
    (!isSkipped && (combined.includes('success') || combined.includes('Your certificate has been renewed')));

  const renewed = Boolean(isSuccess && !isSkipped);
  const skipped = Boolean(isSkipped && !isSuccess);

  let message = '';
  if (renewed) {
    message = domain
      ? `Certificate for ${domain} was successfully renewed.`
      : 'All eligible Let\'s Encrypt certificates were successfully renewed.';
  } else if (skipped) {
    message = domain
      ? `Certificate for ${domain} is not yet due for renewal (>30 days remaining). Use Force Renew to override.`
      : 'Certificates are not yet due for renewal (>30 days remaining). Use Force Renew to override.';
  } else {
    message = domain
      ? `Renewal process completed for ${domain}.`
      : 'Renewal process completed.';
  }

  return {
    renewed,
    skipped,
    message,
    output: combined.trim()
  };
}

/**
 * 4. Renew all certificates or a specific domain
 */
async function renewAll(options = {}) {
  const status = await checkCertbotStatus();
  if (!status.isInstalled) {
    throw new Error('Certbot is not installed on this system.');
  }

  if (certbotBusy) {
    const err = new Error('Another SSL operation is already in progress. Please wait for it to finish.');
    err.status = 409;
    err.isBusy = true;
    throw err;
  }
  certbotBusy = true;

  try {
    const certbotArgs = ['renew', '--non-interactive'];
    if (options.force) {
      certbotArgs.push('--force-renewal');
    }

    const { stdout, stderr } = await execFileAsync('certbot', certbotArgs, { timeout: 120000 });
    const outcome = parseRenewalOutcome(stdout, stderr);

    if (outcome.renewed) {
      await vhostEngine.reloadNginx();
    }

    return {
      success: true,
      renewed: outcome.renewed,
      skipped: outcome.skipped,
      message: outcome.message,
      output: outcome.output
    };
  } catch (err) {
    if (err.isBusy || err.status === 409) throw err;
    const details = err.stderr || err.stdout || err.message;
    const finalErr = new Error(`Certbot renewal failed:\n${details}`);
    if (err.code) finalErr.code = err.code;
    if (err.killed) finalErr.killed = err.killed;
    if (err.signal) finalErr.signal = err.signal;
    throw finalErr;
  } finally {
    certbotBusy = false;
  }
}

async function renewCert(domain, options = {}) {
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!vhostEngine.isValidDomain(cleanDomain)) {
    throw new Error(`Invalid domain name format: "${cleanDomain}"`);
  }

  const status = await checkCertbotStatus();
  if (!status.isInstalled) {
    throw new Error('Certbot is not installed on this system.');
  }

  if (certbotBusy) {
    const err = new Error('Another SSL operation is already in progress. Please wait for it to finish.');
    err.status = 409;
    err.isBusy = true;
    throw err;
  }
  certbotBusy = true;

  try {
    const certbotArgs = ['renew', '--cert-name', cleanDomain, '--non-interactive'];
    if (options.force) {
      certbotArgs.push('--force-renewal');
    }

    const { stdout, stderr } = await execFileAsync('certbot', certbotArgs, { timeout: 120000 });
    const outcome = parseRenewalOutcome(stdout, stderr, cleanDomain);

    if (outcome.renewed) {
      await vhostEngine.reloadNginx();
    }

    return {
      success: true,
      domain: cleanDomain,
      renewed: outcome.renewed,
      skipped: outcome.skipped,
      message: outcome.message,
      output: outcome.output
    };
  } catch (err) {
    if (err.isBusy || err.status === 409) throw err;
    const details = err.stderr || err.stdout || err.message;
    const finalErr = new Error(`Certbot renewal failed for ${cleanDomain}:\n${details}`);
    if (err.code) finalErr.code = err.code;
    if (err.killed) finalErr.killed = err.killed;
    if (err.signal) finalErr.signal = err.signal;
    throw finalErr;
  } finally {
    certbotBusy = false;
  }
}

/**
 * 5. Revoke and delete certificate, then downgrade vHost to HTTP
 */
async function revokeCert(domain) {
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!vhostEngine.isValidDomain(cleanDomain)) {
    throw new Error(`Invalid domain name format: "${cleanDomain}"`);
  }

  const status = await checkCertbotStatus();
  if (!status.isInstalled) {
    throw new Error('Certbot is not installed on this system.');
  }

  if (certbotBusy) {
    const err = new Error('Another SSL operation is already in progress. Please wait for it to finish.');
    err.status = 409;
    err.isBusy = true;
    throw err;
  }
  certbotBusy = true;

  try {
    // Determine certificate file path
    let certPath = path.join(LETSENCRYPT_LIVE_DIR, cleanDomain, 'cert.pem');
    if (!fs.existsSync(certPath)) {
      certPath = path.join(LETSENCRYPT_LIVE_DIR, cleanDomain, 'fullchain.pem');
    }

    let revokeError = null;
    if (fs.existsSync(certPath)) {
      try {
        await execFileAsync(
          'certbot',
          ['revoke', '--cert-path', certPath, '--delete-after-revoke', '--non-interactive'],
          { timeout: 120000 }
        );
      } catch (err) {
        revokeError = err.stderr || err.stdout || err.message;
        // Even if certbot revoke reports already revoked, we proceed to downgrade Nginx
      }
    }

    // Downgrade vHost to HTTP-only so Nginx does not fail
    try {
      await vhostEngine.disableSsl(cleanDomain);
    } catch (downgradeErr) {
      console.warn(`[sslEngine] Warning when disabling SSL for ${cleanDomain}:`, downgradeErr.message);
    }

    await vhostEngine.reloadNginx();

    return {
      success: true,
      domain: cleanDomain,
      revocationWarning: revokeError,
      message: `SSL certificate for ${cleanDomain} revoked and vHost reverted to HTTP-only.`
    };
  } finally {
    certbotBusy = false;
  }
}

module.exports = {
  isValidEmail,
  checkCertbotStatus,
  isCertbotBusy,
  parseCertificatesOutput,
  parseRenewalOutcome,
  getCertificates,
  provisionCert,
  renewAll,
  renewCert,
  revokeCert,
  LETSENCRYPT_LIVE_DIR
};
