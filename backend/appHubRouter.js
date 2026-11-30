const express = require('express');
const router = express.Router();
const appHubEngine = require('./appHubEngine');
const auditLogger = require('./auditLogger');
const auth = require('./auth');

/**
 * Web Apps Hub (1-Click Installer) REST API
 */

// 1. GET /catalog: List all supported marketplace applications
router.get('/catalog', (req, res) => {
  try {
    const catalog = appHubEngine.getCatalog();
    res.json(catalog);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. GET /installed: List all installed apps merged with live Docker container telemetry
router.get('/installed', async (req, res) => {
  try {
    const apps = await appHubEngine.listInstalledApps();
    res.json(apps);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. POST /install: Trigger 1-Click App Provisioning Pipeline
router.post('/install', auth.requireRole(['superadmin', 'operator'], 'apphub'), async (req, res) => {
  try {
    const { appId, domain, adminEmail, adminPassword, customEnv, enableSSL } = req.body || {};

    if (!appId || !domain) {
      return res.status(400).json({ error: 'Fields "appId" and "domain" are required.' });
    }

    const result = await appHubEngine.installApp({
      appId,
      domain,
      adminEmail,
      adminPassword,
      customEnv,
      enableSSL: !!enableSSL
    });

    auditLogger.logEvent({
      action: 'APP_INSTALL',
      performedBy: req.user?.username || 'system',
      target: result.domain,
      details: {
        appId: result.appId,
        appName: result.appName,
        hostPort: result.hostPort,
        dbType: result.dbDetails?.type,
        dbName: result.dbDetails?.name
      },
      severity: 'INFO'
    });

    res.status(201).json(result);
  } catch (err) {
    console.error('[AppHubRouter] Install error:', err);
    res.status(400).json({ error: err.message });
  }
});

// 4. DELETE /installed/:id: Teardown and Uninstall Application
router.delete('/installed/:id', auth.requireRole(['superadmin', 'operator'], 'apphub'), async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ error: 'App identifier is required.' });
    }

    const result = await appHubEngine.uninstallApp(id);

    auditLogger.logEvent({
      action: 'APP_UNINSTALL',
      performedBy: req.user?.username || 'system',
      target: result.domain,
      details: {
        id: result.id,
        appName: result.appName
      },
      severity: 'WARNING'
    });

    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
