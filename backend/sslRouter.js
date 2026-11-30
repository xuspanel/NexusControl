const express = require('express');
const router = express.Router();
const sslEngine = require('./sslEngine');
const vhostEngine = require('./vhostEngine');
const auditLogger = require('./auditLogger');

/**
 * Enterprise SSL & Let's Encrypt Management REST API
 * Upstream guarded by authMiddleware and requireRole(['superadmin', 'operator'])
 */

/**
 * Helper to map Certbot error types into standard HTTP status codes
 */
function handleSslError(err, res) {
  const isBusy = err.status === 409 || err.isBusy || (err.message && err.message.includes('Another SSL operation is already in progress'));
  const isTimeout = err.code === 'ETIMEDOUT' || err.killed || (err.message && (err.message.includes('timed out') || err.message.includes('ETIMEDOUT')));

  if (isBusy) {
    return res.status(409).json({
      error: 'Another SSL operation is already in progress. Please wait for it to finish.',
      isBusy: true
    });
  }

  if (isTimeout) {
    return res.status(504).json({
      error: 'Certbot operation timed out after 120 seconds. Please check port 80 accessibility and DNS records.',
      isTimeout: true
    });
  }

  const statusCode = err.isDnsWarning ? 422 : (err.status || 400);
  return res.status(statusCode).json({
    error: err.message,
    isDnsWarning: !!err.isDnsWarning,
    dnsCheck: err.dnsCheck || null
  });
}

// 1. GET /status: Certbot installation & auto-renewal timer status
router.get('/status', async (req, res) => {
  try {
    const status = await sslEngine.checkCertbotStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. GET /certificates: All managed Nginx domains merged with live Certbot certificate metadata
router.get('/certificates', async (req, res) => {
  try {
    const certs = await sslEngine.getCertificates();
    const vhosts = vhostEngine.listVHosts();

    // Map certs by domain and name
    const certLookup = new Map();
    for (const cert of certs) {
      if (cert.name) {
        certLookup.set(cert.name.toLowerCase(), cert);
      }
      for (const d of cert.domains || []) {
        certLookup.set(d.toLowerCase(), cert);
      }
    }

    const matchedCertNames = new Set();
    const mergedList = [];

    // Process all managed vHosts
    for (const vhost of vhosts) {
      const d = vhost.domain.toLowerCase();
      const matchedCert = certLookup.get(d);

      if (matchedCert) {
        matchedCertNames.add(matchedCert.name);
        mergedList.push({
          domain: vhost.domain,
          secured: true,
          status: matchedCert.status,
          certName: matchedCert.name,
          domains: matchedCert.domains,
          expiryDate: matchedCert.expiryDate,
          daysRemaining: matchedCert.daysRemaining,
          certPath: matchedCert.certPath,
          keyPath: matchedCert.keyPath,
          vhost: {
            type: vhost.type,
            enabled: vhost.enabled,
            target: vhost.target
          }
        });
      } else {
        mergedList.push({
          domain: vhost.domain,
          secured: false,
          status: 'unsecured',
          certName: null,
          domains: [vhost.domain],
          expiryDate: null,
          daysRemaining: 0,
          certPath: null,
          keyPath: null,
          vhost: {
            type: vhost.type,
            enabled: vhost.enabled,
            target: vhost.target
          }
        });
      }
    }

    // Include any certificates that exist on the host but are not managed vHosts (e.g., host admin domain)
    for (const cert of certs) {
      if (!matchedCertNames.has(cert.name)) {
        mergedList.push({
          domain: cert.name,
          secured: true,
          status: cert.status,
          certName: cert.name,
          domains: cert.domains,
          expiryDate: cert.expiryDate,
          daysRemaining: cert.daysRemaining,
          certPath: cert.certPath,
          keyPath: cert.keyPath,
          vhost: null
        });
      }
    }

    // Compute KPI statistics
    const stats = {
      totalDomains: mergedList.length,
      securedCount: mergedList.filter(item => item.secured).length,
      expiringCount: mergedList.filter(item => item.status === 'expiring_soon').length,
      unsecuredCount: mergedList.filter(item => !item.secured).length
    };

    res.json({
      certificates: mergedList,
      stats
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. POST /provision: Provision Let's Encrypt certificate for domain
router.post('/provision', async (req, res) => {
  try {
    const { domain, email, force } = req.body || {};

    if (!domain) {
      return res.status(400).json({ error: 'Domain name is required.' });
    }
    if (!vhostEngine.isValidDomain(domain)) {
      return res.status(400).json({ error: `Invalid domain format: "${domain}"` });
    }
    if (!email || !sslEngine.isValidEmail(email)) {
      return res.status(400).json({ error: 'A valid administrator email is required.' });
    }

    const result = await sslEngine.provisionCert(domain, email, { force: !!force });

    // Tamper-Evident SHA-256 Audit Logging
    auditLogger.logEvent({
      action: 'SSL_PROVISION',
      user: req.user?.username || 'root',
      ip: req.clientIp || '127.0.0.1',
      userAgent: req.headers['user-agent'] || 'NexusControl-Client',
      targetResource: `ssl:${domain}`,
      payload: {
        domain,
        email,
        success: true
      }
    });

    res.json(result);
  } catch (err) {
    handleSslError(err, res);
  }
});

// 4. POST /renew: Trigger manual renewal (all or specific domain, with optional force)
router.post('/renew', async (req, res) => {
  try {
    const { domain, force } = req.body || {};

    let result;
    if (domain) {
      if (!vhostEngine.isValidDomain(domain)) {
        return res.status(400).json({ error: `Invalid domain format: "${domain}"` });
      }
      result = await sslEngine.renewCert(domain, { force: !!force });
    } else {
      result = await sslEngine.renewAll({ force: !!force });
    }

    // Tamper-Evident SHA-256 Audit Logging
    auditLogger.logEvent({
      action: 'SSL_RENEW',
      user: req.user?.username || 'root',
      ip: req.clientIp || '127.0.0.1',
      userAgent: req.headers['user-agent'] || 'NexusControl-Client',
      targetResource: domain ? `ssl:${domain}` : 'ssl:all',
      payload: {
        domain: domain || 'all',
        force: !!force,
        renewed: result.renewed,
        skipped: result.skipped,
        success: true
      }
    });

    res.json(result);
  } catch (err) {
    handleSslError(err, res);
  }
});

// 5. DELETE /:domain: Revoke certificate and downgrade vHost to HTTP
router.delete('/:domain', async (req, res) => {
  try {
    const { domain } = req.params;

    if (!vhostEngine.isValidDomain(domain)) {
      return res.status(400).json({ error: `Invalid domain format: "${domain}"` });
    }

    const result = await sslEngine.revokeCert(domain);

    // Tamper-Evident SHA-256 Audit Logging
    auditLogger.logEvent({
      action: 'SSL_REVOKE',
      user: req.user?.username || 'root',
      ip: req.clientIp || '127.0.0.1',
      userAgent: req.headers['user-agent'] || 'NexusControl-Client',
      targetResource: `ssl:${domain}`,
      payload: {
        domain,
        success: true
      }
    });

    res.json(result);
  } catch (err) {
    handleSslError(err, res);
  }
});

module.exports = router;
