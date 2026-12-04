const express = require('express');
const router = express.Router();
const licenseEngine = require('./licenseEngine');
const auditLogger = require('./auditLogger');
const { requireRole } = require('./auth');

/**
 * GET /api/license/status
 * Available to all authenticated users (for status display and TopNav banners)
 */
router.get('/status', (req, res) => {
  try {
    const status = licenseEngine.getLicenseStatus();
    res.json({ success: true, ...status });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/license/activate
 * SuperAdmin only — verify offline NX1.* token or exchange short activation key
 */
router.post('/activate', requireRole(['superadmin']), async (req, res) => {
  const { licenseKey } = req.body || {};

  try {
    const status = await licenseEngine.activateLicense(licenseKey);

    auditLogger.logEvent({
      action: 'LICENSE_ACTIVATE',
      user: req.user?.username || 'admin',
      ip: req.clientIp || req.ip || '127.0.0.1',
      userAgent: req.headers['user-agent'] || 'NexusControl-Client',
      targetResource: status.licenseId || 'license',
      payload: {
        tier: status.tier,
        state: status.state,
        maxNodes: status.maxNodes,
        expiresAt: status.expiresAt,
        airGapped: status.airGapped
      }
    });

    res.json({ success: true, ...status });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.publicMessage || err.message });
  }
});

/**
 * POST /api/license/refresh
 * SuperAdmin only — trigger immediate local re-verification / online heartbeat
 */
router.post('/refresh', requireRole(['superadmin']), async (req, res) => {
  try {
    const status = await licenseEngine.refreshLicense();
    res.json({ success: true, ...status });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

/**
 * DELETE /api/license
 * SuperAdmin only — deactivate this host and release seat
 */
router.delete('/', requireRole(['superadmin']), async (req, res) => {
  try {
    const previous = licenseEngine.getLicenseStatus();
    const result = await licenseEngine.deactivateLicense();

    auditLogger.logEvent({
      action: 'LICENSE_DEACTIVATE',
      user: req.user?.username || 'admin',
      ip: req.clientIp || req.ip || '127.0.0.1',
      userAgent: req.headers['user-agent'] || 'NexusControl-Client',
      targetResource: previous.licenseId || 'license',
      payload: {
        previousTier: previous.tier,
        remoteReleased: result.remoteReleased
      }
    });

    res.json({
      success: true,
      deactivated: result.deactivated,
      remoteReleased: result.remoteReleased,
      ...result.status
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

module.exports = router;
