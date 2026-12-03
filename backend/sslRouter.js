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
          authenticator: matchedCert.authenticator || 'nginx',
          isLegacyWebroot: Boolean(matchedCert.isLegacyWebroot),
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
          authenticator: 'none',
          isLegacyWebroot: false,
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
          authenticator: cert.authenticator || 'nginx',
          isLegacyWebroot: Boolean(cert.isLegacyWebroot),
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

// 3. GET /jobs: List recent/active SSL asynchronous jobs
router.get('/jobs', (req, res) => {
  try {
    const jobs = sslEngine.listJobs();
    res.json({ jobs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. GET /jobs/:jobId: Get live status and logs of a specific SSL job
router.get('/jobs/:jobId', (req, res) => {
  try {
    const job = sslEngine.getJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: `SSL Job ${req.params.jobId} not found.` });
    }
    res.json(job);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4b. GET /nginx-config/:domain: Resolve and read active Nginx .conf for any SSL domain (managed or brownfield)
router.get('/nginx-config/:domain', (req, res) => {
  try {
    const { domain } = req.params;
    const data = vhostEngine.readNginxConfigForDomain(domain);
    res.json(data);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// 4c. PUT /nginx-config/:domain: Validate (nginx -t), save, auto-rollback on error, reload, and audit log
router.put('/nginx-config/:domain', async (req, res) => {
  try {
    const { domain } = req.params;
    const { content } = req.body || {};
    const result = await vhostEngine.saveNginxConfigForDomain(domain, content);

    auditLogger.logEvent({
      action: 'NGINX_CONFIG_EDIT',
      user: req.user?.username || 'root',
      ip: req.clientIp || req.ip || '127.0.0.1',
      userAgent: req.headers['user-agent'] || 'NexusControl-Client',
      targetResource: `nginx:${result.domain}`,
      payload: {
        domain: result.domain,
        filePath: result.filePath,
        managed: result.managed,
        success: true
      }
    });

    res.json(result);
  } catch (err) {
    const status = err.status || (err.nginxStderr ? 400 : 500);
    res.status(status).json({
      error: err.message,
      nginxStderr: err.nginxStderr || null,
      rolledBack: Boolean(err.rolledBack)
    });
  }
});

// 5. POST /provision: Enqueue Let's Encrypt certificate provisioning job (Async 202 Accepted)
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

    const job = sslEngine.enqueueSslJob(
      'provision',
      { domain, email, force: !!force },
      {
        user: req.user?.username || 'root',
        ip: req.clientIp || '127.0.0.1',
        userAgent: req.headers['user-agent'] || 'NexusControl-Client'
      }
    );

    res.status(202).json({
      jobId: job.id,
      status: job.status,
      domain: job.domain,
      message: `SSL certificate provisioning job queued for ${job.domain}.`
    });
  } catch (err) {
    handleSslError(err, res);
  }
});

// 6. POST /renew: Enqueue manual renewal job (Async 202 Accepted)
router.post('/renew', async (req, res) => {
  try {
    const { domain, force } = req.body || {};

    if (domain && !vhostEngine.isValidDomain(domain)) {
      return res.status(400).json({ error: `Invalid domain format: "${domain}"` });
    }

    const type = domain ? 'renew' : 'renew_all';
    const job = sslEngine.enqueueSslJob(
      type,
      { domain: domain || null, force: !!force },
      {
        user: req.user?.username || 'root',
        ip: req.clientIp || '127.0.0.1',
        userAgent: req.headers['user-agent'] || 'NexusControl-Client'
      }
    );

    res.status(202).json({
      jobId: job.id,
      status: job.status,
      domain: job.domain,
      message: domain ? `SSL renewal job queued for ${domain}.` : 'Batch SSL renewal job queued.'
    });
  } catch (err) {
    handleSslError(err, res);
  }
});

// 7. DELETE /:domain: Enqueue certificate revocation job (Async 202 Accepted)
router.delete('/:domain', async (req, res) => {
  try {
    const { domain } = req.params;

    if (!vhostEngine.isValidDomain(domain)) {
      return res.status(400).json({ error: `Invalid domain format: "${domain}"` });
    }

    const job = sslEngine.enqueueSslJob(
      'revoke',
      { domain },
      {
        user: req.user?.username || 'root',
        ip: req.clientIp || '127.0.0.1',
        userAgent: req.headers['user-agent'] || 'NexusControl-Client'
      }
    );

    res.status(202).json({
      jobId: job.id,
      status: job.status,
      domain: job.domain,
      message: `SSL revocation job queued for ${domain}.`
    });
  } catch (err) {
    handleSslError(err, res);
  }
});

module.exports = router;
