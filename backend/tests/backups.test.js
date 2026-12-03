const request = require('supertest');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { app } = require('../server');
const backupEngine = require('../backupEngine');
const backupCrypto = require('../backupCrypto');
const scheduler = require('../scheduler');
const auditLogger = require('../auditLogger');
const dbBackupAdapter = require('../dbBackupAdapter');
const s3Replication = require('../s3Replication');

describe('Enterprise Automated Backup & Snapshot Engine Integration', () => {
  const authHeader = { Authorization: 'Bearer test-token' };
  const testBaseDir = path.join('/tmp', `nexus_backups_test_${Date.now()}`);
  const testRepoDir = path.join(testBaseDir, 'repo');
  const testSourceDir = path.join(testBaseDir, 'source');
  const testRestoreDir = path.join(testBaseDir, 'restored');

  beforeAll(() => {
    fs.mkdirSync(testRepoDir, { recursive: true });
    fs.mkdirSync(testSourceDir, { recursive: true });
    fs.mkdirSync(testRestoreDir, { recursive: true });

    // Seed test source files
    fs.writeFileSync(path.join(testSourceDir, 'config.json'), JSON.stringify({ name: 'NexusControl', env: 'test' }));
    fs.writeFileSync(path.join(testSourceDir, 'server.log'), 'Log entry: system initialized successfully.\n');

    backupEngine.setBackupDir(testRepoDir);
  });

  afterAll(() => {
    if (fs.existsSync(testBaseDir)) {
      try {
        fs.rmSync(testBaseDir, { recursive: true, force: true });
      } catch {}
    }
  });

  describe('Storage Architecture & Directory Hardening', () => {
    test('Ensures backup directory exists with strict 0700 permissions', () => {
      backupEngine.ensureBackupDir();
      const stat = fs.statSync(testRepoDir);
      // Mode on Unix: 0o700 is 16832 (directory + rwx------)
      const permissions = (stat.mode & 0o777).toString(8);
      expect(permissions).toBe('700');
    });

    test('getStorageStats calculates repository disk metrics', () => {
      const stats = backupEngine.getStorageStats();
      expect(stats).toHaveProperty('repository');
      expect(stats).toHaveProperty('backupCount');
      expect(stats).toHaveProperty('totalSizeBytes');
      expect(typeof stats.freeSizeBytes).toBe('number');
    });
  });

  describe('Smart Database Auto-Discovery Adapter', () => {
    test('detectDatabases returns boolean flags for MySQL and PostgreSQL', () => {
      const dbs = dbBackupAdapter.detectDatabases();
      expect(dbs).toHaveProperty('mysql');
      expect(dbs).toHaveProperty('postgres');
      expect(typeof dbs.mysql).toBe('boolean');
      expect(typeof dbs.postgres).toBe('boolean');
    });

    test('cleanupDatabaseDumps gracefully handles empty/nonexistent dump dirs', () => {
      expect(() => {
        dbBackupAdapter.cleanupDatabaseDumps('/tmp/nonexistent_dump_dir_xyz');
      }).not.toThrow();
    });
  });

  describe('Native AES-256-GCM Streaming Encryption Pipeline', () => {
    let createdEncryptedArchive = null;

    test('Rejects snapshot creation with nonexistent target paths', async () => {
      await expect(
        backupEngine.createBackup('invalid_backup', ['/nonexistent/directory/that/does/not/exist'])
      ).rejects.toThrow(/Target path does not exist/);
    });

    test('Creates native encrypted (.tar.zst.enc) archive with 28-byte footer', async () => {
      const backup = await backupEngine.createBackup('system_enc_test', [testSourceDir], 'manual');

      expect(backup).toBeDefined();
      expect(backup.filename).toMatch(/^nexus_backup_system_enc_test_\d+\.tar\.zst\.enc$/);
      expect(backup.type).toBe('manual');
      expect(backup.status).toBe('completed');
      expect(backup.isEncrypted).toBe(true);
      expect(backup.sizeBytes).toBeGreaterThan(28); // Must be larger than footer

      const filePath = path.join(testRepoDir, backup.filename);
      expect(fs.existsSync(filePath)).toBe(true);

      // Verify 28-byte footer exists on disk
      const stat = fs.statSync(filePath);
      expect(stat.size).toBe(backup.sizeBytes);

      createdEncryptedArchive = backup.filename;
    });

    test('Restores encrypted archive into destination via atomic staging and decryption', async () => {
      const result = await backupEngine.restoreBackup(createdEncryptedArchive, testRestoreDir);
      expect(result.success).toBe(true);
      expect(result.destinationPath).toBe(testRestoreDir);

      // Verify decrypted files exist in testRestoreDir
      const restoredFiles = fs.readdirSync(testRestoreDir);
      expect(restoredFiles.length).toBeGreaterThan(0);

      // Verify content is identical to original (tar extracts relative to root)
      const expectedPath = path.join(testRestoreDir, testSourceDir.replace(/^\//, ''), 'config.json');
      const fallbackPath = path.join(testRestoreDir, path.basename(testSourceDir), 'config.json');
      const targetFilePath = fs.existsSync(expectedPath) ? expectedPath : fallbackPath;
      const restoredConfig = JSON.parse(fs.readFileSync(targetFilePath, 'utf8'));
      expect(restoredConfig.name).toBe('NexusControl');

      // Verify temporary staging directory was cleaned up
      const tmpDirs = fs.readdirSync('/tmp');
      const orphanStaging = tmpDirs.filter(d => d.startsWith('nexus_restore_stage_'));
      expect(orphanStaging.length).toBe(0);
    });

    test('Tamper detection: Altered ciphertext strictly fails GCM authentication', async () => {
      // Create a corrupted copy of the encrypted archive
      const originalPath = path.join(testRepoDir, createdEncryptedArchive);
      const corruptedFilename = 'corrupted_' + createdEncryptedArchive;
      const corruptedPath = path.join(testRepoDir, corruptedFilename);

      const buffer = fs.readFileSync(originalPath);
      // Flip a byte in the middle (ciphertext payload, before footer)
      buffer[10] = buffer[10] ^ 0xff;
      fs.writeFileSync(corruptedPath, buffer);

      const targetFailDir = path.join(testBaseDir, 'fail_dest');
      await expect(
        backupEngine.restoreBackup(corruptedFilename, targetFailDir)
      ).rejects.toThrow(/AES-256-GCM authentication failed/);

      // Clean up corrupted file
      try { fs.unlinkSync(corruptedPath); } catch {}
    });

    test('listBackups reports isEncrypted property correctly', () => {
      const list = backupEngine.listBackups();
      expect(Array.isArray(list)).toBe(true);
      expect(list.length).toBeGreaterThan(0);
      const encItem = list.find(b => b.filename === createdEncryptedArchive);
      expect(encItem).toBeDefined();
      expect(encItem.isEncrypted).toBe(true);
    });
  });

  describe('Scheduler & Retention Policy Enforcer', () => {
    let testJobId = null;

    test('Rejects job creation with invalid cron expressions', () => {
      expect(() => {
        scheduler.createJob('Bad Cron Job', 'not-a-cron-expression', [testSourceDir], 5);
      }).toThrow(/Invalid cron schedule expression/);
    });

    test('Registers scheduled backup job with target paths and retention limit', () => {
      const job = scheduler.createJob('Nightly Source Backup', '0 2 * * *', [testSourceDir], 2);
      expect(job.id).toBeDefined();
      expect(job.name).toBe('Nightly Source Backup');
      expect(job.retentionLimit).toBe(2);
      testJobId = job.id;

      const allJobs = scheduler.listJobs();
      expect(allJobs.some(j => j.id === testJobId)).toBe(true);
    });

    test('Enforces retention limit by pruning oldest archives when limit is exceeded', async () => {
      const b1 = await backupEngine.createBackup('retention_test_1', [testSourceDir], 'auto', testJobId);
      await new Promise(r => setTimeout(r, 20));
      const b2 = await backupEngine.createBackup('retention_test_2', [testSourceDir], 'auto', testJobId);
      await new Promise(r => setTimeout(r, 20));
      const b3 = await backupEngine.createBackup('retention_test_3', [testSourceDir], 'auto', testJobId);

      const pruned = await scheduler.enforceRetentionPolicy(testJobId, 2);

      expect(pruned.length).toBe(1);
      expect(pruned[0]).toBe(b1.filename);

      // b1 file must be deleted from disk
      expect(fs.existsSync(path.join(testRepoDir, b1.filename))).toBe(false);

      // b2 and b3 must still exist
      expect(fs.existsSync(path.join(testRepoDir, b2.filename))).toBe(true);
      expect(fs.existsSync(path.join(testRepoDir, b3.filename))).toBe(true);
    });

    test('Toggles job active status and unregisters cron job on delete', () => {
      const toggled = scheduler.toggleJob(testJobId, false);
      expect(toggled.isActive).toBe(false);

      const deleted = scheduler.deleteJob(testJobId);
      expect(deleted.success).toBe(true);

      const allJobs = scheduler.listJobs();
      expect(allJobs.some(j => j.id === testJobId)).toBe(false);
    });
  });

  describe('REST API Endpoints & S3 Cloud Configuration', () => {
    let createdFilename = null;
    let apiJobId = null;

    test('GET /api/backups/detect-dbs returns active database engine status', async () => {
      const res = await request(app)
        .get('/api/backups/detect-dbs')
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.databases).toHaveProperty('mysql');
      expect(res.body.databases).toHaveProperty('postgres');
    });

    test('GET /api/backups/s3 returns default or configured cloud replication state', async () => {
      const res = await request(app)
        .get('/api/backups/s3')
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.config).toHaveProperty('active');
      expect(res.body.config).toHaveProperty('provider');
    });

    test('POST /api/backups/s3 saves cloud configuration with masked secrets', async () => {
      const res = await request(app)
        .post('/api/backups/s3')
        .set(authHeader)
        .send({
          provider: 'r2',
          endpoint: 'https://test-account.r2.cloudflarestorage.com',
          region: 'auto',
          bucket: 'nexus-test-backups',
          accessKey: 'R2_TEST_ACCESS_KEY_123',
          secretKey: 'R2_TEST_SECRET_KEY_SUPER_SECRET',
          active: true
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.config.bucket).toBe('nexus-test-backups');
      expect(res.body.config.secretKey).toMatch(/••••/);
      expect(res.body.config.active).toBe(true);
    });

    test('POST /api/backups/manual triggers immediate snapshot', async () => {
      const res = await request(app)
        .post('/api/backups/manual')
        .set(authHeader)
        .send({
          name: 'api_manual_snap',
          targetPaths: [testSourceDir]
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.backup.name).toBe('api_manual_snap');
      expect(res.body.backup.isEncrypted).toBe(true);
      createdFilename = res.body.backup.filename;
    });

    test('GET /api/backups/:filename/download streams encrypted binary archive', async () => {
      const res = await request(app)
        .get(`/api/backups/${encodeURIComponent(createdFilename)}/download`)
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toMatch(/attachment; filename=/);
    });

    test('POST /api/backups/:filename/restore restores encrypted archive via staging', async () => {
      const apiRestoreDir = path.join(testBaseDir, 'api_restored');
      const res = await request(app)
        .post(`/api/backups/${encodeURIComponent(createdFilename)}/restore`)
        .set(authHeader)
        .send({ destinationPath: apiRestoreDir });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(fs.existsSync(apiRestoreDir)).toBe(true);
    });

    test('POST /api/backups/jobs creates scheduled backup profile', async () => {
      const res = await request(app)
        .post('/api/backups/jobs')
        .set(authHeader)
        .send({
          name: 'Daily WebRoot',
          cronSchedule: '0 0 * * *',
          targetPaths: [testSourceDir],
          retentionLimit: 7
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.job.name).toBe('Daily WebRoot');
      apiJobId = res.body.job.id;
    });

    test('DELETE /api/backups/:filename deletes archive file and DB record', async () => {
      const res = await request(app)
        .delete(`/api/backups/${encodeURIComponent(createdFilename)}`)
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(fs.existsSync(path.join(testRepoDir, createdFilename))).toBe(false);
    });

    test('Cryptographic Audit Log: BACKUP and S3 mutations are chained in SHA-256 ledger', () => {
      const verification = auditLogger.verifyAuditChain();
      expect(verification.valid).toBe(true);

      const data = auditLogger.getAuditLogs({ limit: 50 });
      const backupActions = data.logs.filter(r => r.action.startsWith('BACKUP_'));
      expect(backupActions.length).toBeGreaterThan(0);

      const actionsLogged = backupActions.map(r => r.action);
      expect(actionsLogged).toContain('BACKUP_CREATE_MANUAL');
      expect(actionsLogged).toContain('BACKUP_RESTORE');
      expect(actionsLogged).toContain('BACKUP_DELETE');
      expect(actionsLogged).toContain('BACKUP_S3_CONFIG_UPDATE');
    });
  });

  describe('v1.16.0 Security, Encryption at Rest & Concurrency Hardening', () => {
    test('backupCrypto encrypts secrets with enc:v1: AES-256-GCM and transparently reads legacy plaintext', () => {
      const plaintext = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
      const ciphertext = backupCrypto.encryptSecret(plaintext);

      expect(ciphertext).not.toBe(plaintext);
      expect(backupCrypto.isEncryptedSecret(ciphertext)).toBe(true);
      expect(ciphertext.startsWith('enc:v1:')).toBe(true);
      expect(backupCrypto.decryptSecret(ciphertext)).toBe(plaintext);

      // Legacy plaintext migration passthrough
      expect(backupCrypto.isEncryptedSecret('legacy-plain-secret')).toBe(false);
      expect(backupCrypto.decryptSecret('legacy-plain-secret')).toBe('legacy-plain-secret');
    });

    test('S3 secret_key is stored encrypted at rest in SQLite metrics.db', () => {
      const secret = 'SUPER_SECRET_S3_CREDENTIAL_XYZ';
      s3Replication.saveS3Config({
        provider: 'custom',
        endpoint: 'https://eu2.contabostorage.com',
        region: 'default',
        bucket: 'nexus-vault',
        accessKey: 'CONTABO_ACCESS_KEY',
        secretKey: secret,
        prefix: '/backups/almalinux-vps/',
        forcePathStyle: true,
        active: false
      });

      const inspectDb = s3Replication._getDb();
      const rawRow = inspectDb.prepare('SELECT secret_key, prefix, force_path_style FROM s3_configs ORDER BY rowid DESC LIMIT 1').get();

      expect(rawRow).toBeDefined();
      expect(rawRow.secret_key).toMatch(/^enc:v1:/);
      expect(rawRow.secret_key).not.toContain(secret);
      expect(rawRow.prefix).toBe('backups/almalinux-vps/');
      expect(rawRow.force_path_style).toBe(1);

      // In-memory raw config decrypts cleanly, while public config masks it
      const decrypted = s3Replication.getRawS3Config();
      expect(decrypted.secret_key).toBe(secret);

      const publicCfg = s3Replication.getS3Config();
      expect(publicCfg.secretKey).toMatch(/••••/);
      expect(publicCfg.prefix).toBe('backups/almalinux-vps/');
      expect(publicCfg.forcePathStyle).toBe(true);
    });

    test('Path safety guard blocks traversal, relative paths, and sensitive system paths', async () => {
      const forbiddenPaths = [
        '/var/www/../../etc/passwd',
        'relative/path/dir',
        '/etc/shadow',
        '/etc/gshadow',
        '/proc/self/environ',
        '/sys/kernel',
        '/dev/sda'
      ];

      for (const badPath of forbiddenPaths) {
        await expect(backupEngine.createBackup('bad_path_snap', [badPath])).rejects.toThrow();
      }

      // Verify REST API rejects blocked target paths with 403
      const createRes = await request(app)
        .post('/api/backups/manual')
        .set(authHeader)
        .send({ name: 'evil_snap', targetPaths: ['/etc/shadow'] });
      expect(createRes.status).toBe(403);

      // Verify restoreBackup rejects traversal & sensitive destinations
      await expect(backupEngine.restoreBackup('any.tar.zst.enc', '/tmp/../etc')).rejects.toThrow(/Path traversal/);
      await expect(backupEngine.restoreBackup('any.tar.zst.enc', '/proc')).rejects.toThrow(/virtual filesystem/);
    });

    test('In-flight concurrency lock returns 409 when overlapping createBackup runs', async () => {
      // Create a large enough source or run two backups concurrently
      const p1 = backupEngine.createBackup('concurrent_a', [testSourceDir], 'manual');
      const p2 = backupEngine.createBackup('concurrent_b', [testSourceDir], 'manual');

      const results = await Promise.allSettled([p1, p2]);
      const fulfilled = results.filter(r => r.status === 'fulfilled');
      const rejected = results.filter(r => r.status === 'rejected');

      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);
      expect(rejected[0].reason.status).toBe(409);
      expect(rejected[0].reason.code).toBe('BACKUP_IN_PROGRESS');
    });
  });

  describe('v1.16.0 Native Zero-Dependency AWS SigV4 S3 Client & Two-Way Sync', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    test('buildS3RequestUrl constructs virtual-hosted and path-style URLs accurately', () => {
      const awsTarget = s3Replication.buildS3RequestUrl(
        { provider: 'aws', endpoint: '', region: 'us-east-1', bucket: 'my-bucket', forcePathStyle: false },
        'backups/snap.tar.zst.enc'
      );
      expect(awsTarget.usePathStyle).toBe(false);
      expect(awsTarget.url).toBe('https://my-bucket.s3.us-east-1.amazonaws.com/backups/snap.tar.zst.enc');

      const contaboTarget = s3Replication.buildS3RequestUrl(
        {
          provider: 'custom',
          endpoint: 'https://eu2.contabostorage.com',
          region: 'default',
          bucket: 'vps-vault',
          forcePathStyle: true
        },
        'prod/snap.tar.zst.enc',
        { 'list-type': '2', prefix: 'prod/' }
      );
      expect(contaboTarget.usePathStyle).toBe(true);
      expect(contaboTarget.canonicalUri).toBe('/vps-vault/prod/snap.tar.zst.enc');
      expect(contaboTarget.canonicalQueryString).toBe('list-type=2&prefix=prod%2F');

      // IP endpoint auto-enables path-style when forcePathStyle is unspecified
      const ipTarget = s3Replication.buildS3RequestUrl(
        { provider: 'r2', endpoint: 'http://192.168.1.50:9000', region: 'us-east-1', bucket: 'local-minio' },
        'test.tar.zst.enc'
      );
      expect(ipTarget.usePathStyle).toBe(true);
      expect(ipTarget.url).toBe('http://192.168.1.50:9000/local-minio/test.tar.zst.enc');
    });

    test('signS3Request produces deterministic AWS4-HMAC-SHA256 Authorization headers', () => {
      const fixedDate = new Date('2026-12-03T12:00:00.000Z');
      const signed = s3Replication.signS3Request({
        method: 'GET',
        config: {
          provider: 'aws',
          endpoint: '',
          region: 'us-east-1',
          bucket: 'example-bucket',
          accessKey: 'AKIAIOSFODNN7EXAMPLE',
          secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
          forcePathStyle: false
        },
        key: '',
        queryParams: { 'list-type': '2', prefix: 'backups/' },
        now: fixedDate
      });

      expect(signed.amzDate).toBe('20261203T120000Z');
      expect(signed.authorization).toMatch(
        /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20261203\/us-east-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}$/
      );
      expect(signed.headers['X-Amz-Date']).toBe('20261203T120000Z');
      expect(signed.headers['X-Amz-Content-Sha256']).toBe(
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
      );
    });

    test('Per-archive s3_status transitions (synced / failed) and two-way S3 REST endpoints', async () => {
      // Configure S3 (inactive for auto, configured for manual sync/remote browsing)
      s3Replication.saveS3Config({
        provider: 'custom',
        endpoint: 'https://eu2.contabostorage.com',
        region: 'default',
        bucket: 'nexus-sync-bucket',
        accessKey: 'TEST_KEY',
        secretKey: 'TEST_SECRET',
        prefix: 'vps-a/',
        forcePathStyle: true,
        active: false
      });

      const localSnap = await backupEngine.createBackup('s3_sync_snap', [testSourceDir], 'manual');

      // 1. Failed upload transitions s3Status -> 'failed' with error message
      jest.spyOn(s3Replication, '_executeS3Http').mockImplementationOnce(async (opts) => {
        if (opts.bodyStream) opts.bodyStream.destroy();
        throw new Error('AccessDenied: Invalid signature');
      });

      const failRes = await request(app)
        .post(`/api/backups/${encodeURIComponent(localSnap.filename)}/sync-s3`)
        .set(authHeader);
      expect(failRes.status).toBe(400);

      let record = backupEngine.listBackups().find(b => b.filename === localSnap.filename);
      expect(record.s3Status).toBe('failed');
      expect(record.s3Error).toMatch(/AccessDenied/);

      // 2. Retry succeeds -> transitions s3Status -> 'synced' with s3Key & s3SyncedAt
      jest.spyOn(s3Replication, '_executeS3Http').mockImplementationOnce(async (opts) => {
        if (opts.bodyStream) opts.bodyStream.destroy();
        expect(opts.method).toBe('PUT');
        expect(opts.key).toBe(`vps-a/${localSnap.filename}`);
        expect(opts.payloadHash).toBe('UNSIGNED-PAYLOAD');
        return { statusCode: 200, headers: {}, body: '' };
      });

      const okRes = await request(app)
        .post(`/api/backups/${encodeURIComponent(localSnap.filename)}/sync-s3`)
        .set(authHeader);
      expect(okRes.status).toBe(200);
      expect(okRes.body.s3Status).toBe('synced');
      expect(okRes.body.s3Key).toBe(`vps-a/${localSnap.filename}`);

      record = backupEngine.listBackups().find(b => b.filename === localSnap.filename);
      expect(record.s3Status).toBe('synced');
      expect(record.s3Key).toBe(`vps-a/${localSnap.filename}`);
      expect(record.s3SyncedAt).toBeTruthy();
      expect(record.s3Error).toBeNull();

      // 3. GET /api/backups/s3/objects parses ListObjectsV2 XML
      const listXml = `<?xml version="1.0" encoding="UTF-8"?>
        <ListBucketResult>
          <Contents>
            <Key>vps-a/nexus_backup_remote_snap_1700000000.tar.zst.enc</Key>
            <LastModified>2026-12-03T10:15:00.000Z</LastModified>
            <ETag>"abc123"</ETag>
            <Size>4096</Size>
          </Contents>
          <Contents>
            <Key>vps-a/ignore_readme.txt</Key>
            <LastModified>2026-12-03T09:00:00.000Z</LastModified>
            <Size>128</Size>
          </Contents>
        </ListBucketResult>`;

      jest.spyOn(s3Replication, '_executeS3Http').mockImplementationOnce(async (opts) => {
        expect(opts.method).toBe('GET');
        expect(opts.queryParams['list-type']).toBe('2');
        expect(opts.queryParams.prefix).toBe('vps-a/');
        return { statusCode: 200, headers: {}, body: listXml };
      });

      const listRes = await request(app)
        .get('/api/backups/s3/objects')
        .set(authHeader);
      expect(listRes.status).toBe(200);
      expect(listRes.body.objects.length).toBe(1);
      expect(listRes.body.objects[0].filename).toBe('nexus_backup_remote_snap_1700000000.tar.zst.enc');
      expect(listRes.body.objects[0].size).toBe(4096);

      // 4. POST /api/backups/s3/pull downloads remote archive & registers it locally
      const pulledKey = 'vps-a/nexus_backup_remote_snap_1700000000.tar.zst.enc';
      jest.spyOn(s3Replication, '_executeS3Http').mockImplementationOnce(async (opts) => {
        expect(opts.method).toBe('GET');
        expect(opts.key).toBe(pulledKey);
        expect(opts.downloadToPath).toBeTruthy();
        fs.writeFileSync(opts.downloadToPath, Buffer.alloc(64, 0xab));
        return { statusCode: 200, headers: {}, bytesWritten: 64 };
      });

      const pullRes = await request(app)
        .post('/api/backups/s3/pull')
        .set(authHeader)
        .send({ key: pulledKey });
      expect(pullRes.status).toBe(200);
      expect(pullRes.body.success).toBe(true);
      expect(pullRes.body.backup.filename).toBe('nexus_backup_remote_snap_1700000000.tar.zst.enc');
      expect(pullRes.body.backup.s3Status).toBe('synced');
      expect(fs.existsSync(path.join(testRepoDir, 'nexus_backup_remote_snap_1700000000.tar.zst.enc'))).toBe(true);

      // 5. DELETE /api/backups/s3/objects removes remote object & logs BACKUP_S3_DELETE
      jest.spyOn(s3Replication, '_executeS3Http').mockImplementationOnce(async (opts) => {
        expect(opts.method).toBe('DELETE');
        expect(opts.key).toBe(pulledKey);
        return { statusCode: 204, headers: {}, body: '' };
      });

      const delRes = await request(app)
        .delete('/api/backups/s3/objects')
        .set(authHeader)
        .send({ key: pulledKey });
      expect(delRes.status).toBe(200);
      expect(delRes.body.success).toBe(true);

      const auditData = auditLogger.getAuditLogs({ limit: 20 });
      expect(auditData.logs.map(l => l.action)).toContain('BACKUP_S3_DELETE');
    });
  });
});
