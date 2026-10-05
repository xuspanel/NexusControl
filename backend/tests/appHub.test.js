const request = require('supertest');
const { app } = require('../server');
const appHubEngine = require('../appHubEngine');
const dbModule = require('../db');

describe('Web Apps Hub (1-Click Installer) Test Suite', () => {
  const authHeader = { Authorization: 'Bearer test-token' };

  describe('App Catalog Definitions', () => {
    test('getCatalog returns array of supported applications', () => {
      const catalog = appHubEngine.getCatalog();
      expect(Array.isArray(catalog)).toBe(true);
      expect(catalog.length).toBeGreaterThanOrEqual(4);

      const appIds = catalog.map(a => a.id);
      expect(appIds).toContain('wordpress');
      expect(appIds).toContain('ghost');
      expect(appIds).toContain('uptime-kuma');
      expect(appIds).toContain('nextcloud');
    });

    test('Each catalog entry has required enterprise metadata', () => {
      const catalog = appHubEngine.getCatalog();
      for (const item of catalog) {
        expect(item).toHaveProperty('id');
        expect(item).toHaveProperty('name');
        expect(item).toHaveProperty('description');
        expect(item).toHaveProperty('category');
        expect(item).toHaveProperty('requiredDb');
        expect(['mysql', 'postgres', 'none']).toContain(item.requiredDb);
        expect(typeof item.defaultPort).toBe('number');
      }
    });

    test('getCatalogApp retrieves app or returns null', () => {
      const wp = appHubEngine.getCatalogApp('wordpress');
      expect(wp).toBeTruthy();
      expect(wp.name).toBe('WordPress');
      expect(wp.requiredDb).toBe('mysql');

      const nonExistent = appHubEngine.getCatalogApp('non-existent-app-999');
      expect(nonExistent).toBeNull();
    });
  });

  describe('Provisioning Pipeline Validation & Guardrails', () => {
    test('installApp strictly rejects empty appId or domain', async () => {
      await expect(appHubEngine.installApp({ appId: '', domain: 'test.com' }))
        .rejects.toThrow('Application ID is required');

      await expect(appHubEngine.installApp({ appId: 'wordpress', domain: '' }))
        .rejects.toThrow('Invalid or malformed domain');
    });

    test('installApp strictly rejects unsupported appId', async () => {
      await expect(appHubEngine.installApp({ appId: 'invalid-app-xyz', domain: 'test.example.com' }))
        .rejects.toThrow('Unsupported application ID');
    });

    test('installApp strictly rejects shell injection in domain name', async () => {
      await expect(appHubEngine.installApp({ appId: 'wordpress', domain: 'example.com; rm -rf /' }))
        .rejects.toThrow('Invalid or malformed domain');
    });

    test('uninstallApp strictly rejects empty id', async () => {
      await expect(appHubEngine.uninstallApp(''))
        .rejects.toThrow('Installed app ID or domain is required');
    });

    test('uninstallApp throws for nonexistent app', async () => {
      await expect(appHubEngine.uninstallApp('nonexistent-app-id-12345'))
        .rejects.toThrow('was not found in installed apps');
    });
  });

  describe('App Hub REST API Endpoints', () => {
    test('GET /api/apphub/catalog returns 200 with catalog array', async () => {
      const res = await request(app)
        .get('/api/apphub/catalog')
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.some(a => a.id === 'wordpress')).toBe(true);
      expect(res.body.some(a => a.id === 'uptime-kuma')).toBe(true);
    });

    test('GET /api/apphub/installed returns 200 with installed array', async () => {
      const res = await request(app)
        .get('/api/apphub/installed')
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    test('POST /api/apphub/install validates required fields', async () => {
      const res = await request(app)
        .post('/api/apphub/install')
        .set(authHeader)
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/required/i);
    });

    test('DELETE /api/apphub/installed/:id returns 400 for nonexistent id', async () => {
      const res = await request(app)
        .delete('/api/apphub/installed/nonexistent-uuid-999')
        .set(authHeader);

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/not found/i);
    });
  });
});
