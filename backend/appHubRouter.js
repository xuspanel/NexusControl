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

// 2. GET / & GET /installed: List all installed apps merged with live Docker container telemetry
const handleListInstalled = async (req, res) => {
  try {
    const apps = await appHubEngine.listInstalledApps();
    res.json(apps);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

router.get('/', handleListInstalled);
router.get('/installed', handleListInstalled);

// 2b. GET /:id/logs & GET /installed/:id/logs: Inspect container logs
const handleGetLogs = async (req, res) => {
  try {
    const { id } = req.params;
    const tail = req.query.tail ? parseInt(req.query.tail, 10) : 50;
    const result = await appHubEngine.getAppLogs(id, tail);
    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

router.get('/:id/logs', auth.requireRole(['superadmin', 'operator'], 'apphub'), handleGetLogs);
router.get('/installed/:id/logs', auth.requireRole(['superadmin', 'operator'], 'apphub'), handleGetLogs);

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
