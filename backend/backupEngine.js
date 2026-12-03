const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const backupCrypto = require('./backupCrypto');
const dbBackupAdapter = require('./dbBackupAdapter');
const s3Replication = require('./s3Replication');
const gdriveReplication = require('./gdriveReplication');
const { randomUUID } = crypto;

const DEFAULT_BACKUP_DIR = '/opt/nexus_backups';
let backupDir = process.env.BACKUP_DIR || DEFAULT_BACKUP_DIR;

const dbPath = process.env.METRICS_DB_PATH || path.join(__dirname, 'metrics.db');
let db = new DatabaseSync(dbPath);

// In-flight concurrency guard & active S3 upload tracker
let activeBackupLock = null; // { name, startedAt } | null
const pendingS3Uploads = new Map(); // filename -> Promise

const BLOCKED_EXACT_PATHS = new Set(['/etc/shadow', '/etc/gshadow']);
const BLOCKED_PREFIX_PATHS = ['/proc', '/sys', '/dev'];

let insertBackupStmt;
let selectAllBackupsStmt;
let selectBackupByFilenameStmt;
let deleteBackupStmt;
let updateBackupS3StatusStmt;

/**
 * Strictly validate target or destination paths (absolute, no '..' traversal, no sensitive kernel/auth paths)
 */
function validateSafePath(inputPath, label = 'Target path') {
  if (!inputPath || typeof inputPath !== 'string' || !inputPath.trim()) {
    const err = new Error(`${label} must be a non-empty absolute path.`);
    err.status = 400;
    throw err;
  }

  if (inputPath.includes('\0')) {
    const err = new Error(`Forbidden: Null byte detected in ${label.toLowerCase()}.`);
    err.status = 403;
    throw err;
  }

  const trimmed = inputPath.trim();
  if (!path.isAbsolute(trimmed)) {
    const err = new Error(`${label} '${trimmed}' must be a non-empty absolute path.`);
    err.status = 400;
    throw err;
  }

  // Reject any '..' traversal segment before normalization
  const rawSegments = trimmed.split(/[\\/]+/);
  if (rawSegments.includes('..')) {
    const err = new Error(`Forbidden: Path traversal ('..') is blocked in ${label.toLowerCase()}: ${trimmed}`);
    err.status = 403;
    throw err;
  }

  const normalized = path.posix.normalize(trimmed).replace(/\/+$/, '') || '/';

  if (BLOCKED_EXACT_PATHS.has(normalized)) {
    const err = new Error(`Forbidden: Access to protected system file '${normalized}' is blocked.`);
    err.status = 403;
    throw err;
  }

  for (const prefix of BLOCKED_PREFIX_PATHS) {
    if (normalized === prefix || normalized.startsWith(`${prefix}/`)) {
      const err = new Error(`Forbidden: Access to system virtual filesystem '${prefix}' is blocked.`);
      err.status = 403;
      throw err;
    }
  }

  return normalized;
}

function ensureBackupDir() {
  try {
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    }
    fs.chmodSync(backupDir, 0o700);
  } catch (err) {
    console.error(`[BackupEngine] Failed to ensure backup directory ${backupDir}:`, err.message);
  }
}

function initDb(databaseInstance) {
  if (databaseInstance) {
    db = databaseInstance;
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS backups (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      type TEXT NOT NULL,
      job_id TEXT,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      paths TEXT NOT NULL,
      s3_status TEXT DEFAULT 'none',
      s3_key TEXT,
      s3_synced_at TEXT,
      s3_error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_backups_created_at ON backups(created_at);
    CREATE INDEX IF NOT EXISTS idx_backups_job_id ON backups(job_id);
  `);

  // Idempotent migrations for pre-v1.16.0 installations
  try { db.exec(`ALTER TABLE backups ADD COLUMN s3_status TEXT DEFAULT 'none';`); } catch {}
  try { db.exec(`ALTER TABLE backups ADD COLUMN s3_key TEXT;`); } catch {}
  try { db.exec(`ALTER TABLE backups ADD COLUMN s3_synced_at TEXT;`); } catch {}
  try { db.exec(`ALTER TABLE backups ADD COLUMN s3_error TEXT;`); } catch {}

  insertBackupStmt = db.prepare(`
    INSERT INTO backups (
      id, filename, name, size_bytes, type, job_id, status, created_at, paths,
      s3_status, s3_key, s3_synced_at, s3_error
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  selectAllBackupsStmt = db.prepare(`
    SELECT * FROM backups ORDER BY created_at DESC
  `);

  selectBackupByFilenameStmt = db.prepare(`
    SELECT * FROM backups WHERE filename = ?
  `);

  deleteBackupStmt = db.prepare(`
    DELETE FROM backups WHERE filename = ?
  `);

  updateBackupS3StatusStmt = db.prepare(`
    UPDATE backups
    SET s3_status = ?, s3_key = ?, s3_synced_at = ?, s3_error = ?
    WHERE filename = ?
  `);
}

ensureBackupDir();
initDb();

function setBackupDir(newDir) {
  backupDir = newDir;
  ensureBackupDir();
}

function getBackupDir() {
  return backupDir;
}

function getActiveBackupLock() {
  return activeBackupLock ? { ...activeBackupLock } : null;
}

/**
 * Update per-archive S3 sync status columns in SQLite
 */
function updateBackupS3Status(filename, { s3Status, s3Key = null, s3SyncedAt = null, s3Error = null }) {
  updateBackupS3StatusStmt.run(
    s3Status || 'none',
    s3Key || null,
    s3SyncedAt || null,
    s3Error || null,
    filename
  );
}

/**
 * Sync a local archive to S3, updating its per-archive status (`pending` -> `synced` | `failed`)
 */
async function syncBackupToS3(filename, options = {}) {
  const safeFilename = path.basename(String(filename || ''));
  if (!safeFilename || safeFilename !== filename) {
    const err = new Error('Invalid backup archive filename.');
    err.status = 400;
    throw err;
  }

  const archivePath = path.join(backupDir, safeFilename);
  if (!fs.existsSync(archivePath)) {
    const err = new Error(`Backup archive not found on disk: ${safeFilename}`);
    err.status = 404;
    throw err;
  }

  updateBackupS3Status(safeFilename, {
    s3Status: 'pending',
    s3Key: null,
    s3SyncedAt: null,
    s3Error: null
  });

  const uploadPromise = (async () => {
    try {
      const result = await s3Replication.uploadToS3(archivePath, options);
      if (result && result.uploaded) {
        updateBackupS3Status(safeFilename, {
          s3Status: 'synced',
          s3Key: result.key,
          s3SyncedAt: result.syncedAt || new Date().toISOString(),
          s3Error: null
        });
        return {
          success: true,
          s3Status: 'synced',
          s3Key: result.key,
          s3SyncedAt: result.syncedAt
        };
      }

      // S3 disabled and not forced
      updateBackupS3Status(safeFilename, { s3Status: 'none' });
      return { success: false, s3Status: 'none', reason: result?.reason || 'disabled' };
    } catch (err) {
      updateBackupS3Status(safeFilename, {
        s3Status: 'failed',
        s3Key: null,
        s3SyncedAt: null,
        s3Error: err.message
      });

      try {
        const alertEngine = require('./alertEngine');
        alertEngine
          .sendAlert(
            '❌ S3 Backup Replication Failed',
            `Cloud replication to S3 failed for ${safeFilename}: ${err.message}`,
            'error',
            'backup'
          )
          .catch(() => {});
      } catch {}

      if (options.rethrow) {
        throw err;
      }
      return { success: false, s3Status: 'failed', error: err.message };
    } finally {
      pendingS3Uploads.delete(safeFilename);
    }
  })();

  pendingS3Uploads.set(safeFilename, uploadPromise);
  return uploadPromise;
}

async function waitForPendingS3Upload(filename) {
  const pending = pendingS3Uploads.get(filename);
  if (pending) {
    try {
      await pending;
    } catch {}
  }
}

/**
 * Execute tar with Zstandard compression and stream through AES-256-GCM cipher
 * Appends 28-byte footer: [IV (12 bytes)] + [Auth Tag (16 bytes)]
 */
function runEncryptedTarCreate(destPath, targetPaths) {
  return new Promise((resolve, reject) => {
    const key = backupCrypto.getOrCreateEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

    const tarArgs = ['--zstd', '-cpf', '-', ...targetPaths];
    const tarProc = spawn('tar', tarArgs);
    const fileOut = fs.createWriteStream(destPath, { mode: 0o600 });

    let stderr = '';
    tarProc.stderr.on('data', (d) => { stderr += d.toString(); });

    let settled = false;
    const handleError = (err) => {
      if (settled) return;
      settled = true;
      try { tarProc.kill(); } catch {}
      try { fileOut.destroy(); } catch {}
      reject(err);
    };

    tarProc.on('error', handleError);
    cipher.on('error', handleError);
    fileOut.on('error', handleError);

    cipher.pipe(fileOut, { end: false });

    cipher.on('end', () => {
      const authTag = cipher.getAuthTag();
      const footer = Buffer.concat([iv, authTag]);
      fileOut.end(footer);
    });

    tarProc.stdout.pipe(cipher);

    tarProc.on('close', (code) => {
      if (code !== 0 && !settled) {
        handleError(new Error(`tar command failed with code ${code}: ${stderr.trim()}`));
      }
    });

    fileOut.on('finish', () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    });
  });
}

/**
 * Execute extraction with streaming AES-256-GCM decryption into tar -x
 */
function runEncryptedTarExtract(archivePath, stagingDir) {
  return new Promise((resolve, reject) => {
    let stat;
    try {
      stat = fs.statSync(archivePath);
      if (stat.size < 28) {
        return reject(new Error('Archive size is smaller than cryptographic footer (corrupted).'));
      }
    } catch (err) {
      return reject(err);
    }

    const fd = fs.openSync(archivePath, 'r');
    const footerBuf = Buffer.alloc(28);
    fs.readSync(fd, footerBuf, 0, 28, stat.size - 28);
    fs.closeSync(fd);

    const iv = footerBuf.subarray(0, 12);
    const authTag = footerBuf.subarray(12, 28);

    const key = backupCrypto.getOrCreateEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);

    const tarArgs = ['--zstd', '-xpf', '-', '-C', stagingDir];
    const tarProc = spawn('tar', tarArgs);

    let stderr = '';
    tarProc.stderr.on('data', (d) => { stderr += d.toString(); });

    let settled = false;
    const handleError = (err) => {
      if (settled) return;
      settled = true;
      try { tarProc.kill(); } catch {}
      reject(err);
    };

    decipher.on('error', (err) => {
      handleError(new Error(`AES-256-GCM authentication failed: ${err.message}`));
    });

    tarProc.on('error', handleError);

    const readStream = fs.createReadStream(archivePath, {
      start: 0,
      end: stat.size - 28 - 1
    });

    readStream.on('error', handleError);
    readStream.pipe(decipher).pipe(tarProc.stdin);

    tarProc.on('close', (code) => {
      if (code === 0 && !settled) {
        settled = true;
        resolve();
      } else if (!settled) {
        handleError(new Error(`tar extraction failed with code ${code}: ${stderr.trim()}`));
      }
    });
  });
}

/**
 * Legacy unencrypted tar extract fallback
 */
function runLegacyTarExtract(archivePath, stagingDir) {
  return new Promise((resolve, reject) => {
    const args = ['--zstd', '-xpf', archivePath, '-C', stagingDir];
    const proc = spawn('tar', args);

    let stderr = '';
    proc.stderr.on('data', (data) => { stderr += data.toString(); });

    proc.on('error', (err) => { reject(new Error(`Failed to spawn tar extract: ${err.message}`)); });

    proc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`tar --zstd extraction failed with code ${code}: ${stderr.trim()}`));
      }
    });
  });
}

/**
 * Create an encrypted snapshot using Zstandard and AES-256-GCM.
 * Enforces an in-flight execution lock and strict path safety.
 */
async function createBackup(name, targetPaths, type = 'manual', jobId = null, options = {}) {
  ensureBackupDir();

  if (!name || typeof name !== 'string') {
    const err = new Error('Backup name is required.');
    err.status = 400;
    throw err;
  }

  if (!Array.isArray(targetPaths) || targetPaths.length === 0) {
    const err = new Error('At least one valid target path must be specified.');
    err.status = 400;
    throw err;
  }

  // Path safety validation & existence check
  const validatedPaths = [];
  for (const p of targetPaths) {
    const normPath = validateSafePath(p, 'Target path');
    if (!fs.existsSync(normPath)) {
      const err = new Error(`Target path does not exist: ${normPath}`);
      err.status = 400;
      throw err;
    }
    validatedPaths.push(normPath);
  }

  // Concurrency guard: reject overlapping snapshot creations
  if (activeBackupLock) {
    const err = new Error(`Another backup operation ('${activeBackupLock.name}') is already in progress. Please wait for it to finish.`);
    err.status = 409;
    err.code = 'BACKUP_IN_PROGRESS';
    throw err;
  }

  activeBackupLock = { name: name.trim(), startedAt: Date.now() };

  const safeName = name.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'snapshot';
  const timestamp = Date.now();
  const filename = `nexus_backup_${safeName}_${timestamp}.tar.zst.enc`;
  const archivePath = path.join(backupDir, filename);
  const backupId = randomUUID();

  let dbDumpResult = null;
  const finalTargetPaths = [...validatedPaths];

  try {
    // 1. Hot-dump detected databases into a unique per-run temp directory
    dbDumpResult = await dbBackupAdapter.performDatabaseDumps();
    if (dbDumpResult && dbDumpResult.dumpDir && dbDumpResult.dumped.length > 0) {
      finalTargetPaths.push(dbDumpResult.dumpDir);
    }

    // 2. Stream tar through AES-256-GCM into archive
    await runEncryptedTarCreate(archivePath, finalTargetPaths);

    const stats = fs.statSync(archivePath);
    const sizeBytes = stats.size;
    const s3Active = s3Replication.isS3Active();
    const initialS3Status = s3Active ? 'pending' : 'none';

    insertBackupStmt.run(
      backupId,
      filename,
      name.trim(),
      sizeBytes,
      type,
      jobId || null,
      'completed',
      timestamp,
      JSON.stringify(validatedPaths),
      initialS3Status,
      null,
      null,
      null
    );

    const backupRecord = {
      id: backupId,
      filename,
      name: name.trim(),
      sizeBytes,
      type,
      jobId,
      status: 'completed',
      createdAt: timestamp,
      paths: validatedPaths,
      isEncrypted: true,
      s3Status: initialS3Status,
      s3Key: null,
      s3SyncedAt: null,
      s3Error: null,
      databasesIncluded: dbDumpResult?.dumped || [],
      dbWarnings: dbDumpResult?.warnings || []
    };

    // 3. Multi-Cloud Replication Hooks
    if (s3Active) {
      if (options.awaitS3) {
        const s3Res = await syncBackupToS3(filename, { rethrow: false });
        backupRecord.s3Status = s3Res.s3Status;
        backupRecord.s3Key = s3Res.s3Key || null;
        backupRecord.s3SyncedAt = s3Res.s3SyncedAt || null;
        backupRecord.s3Error = s3Res.error || null;
      } else {
        // Fire-and-track asynchronously (so HTTP returns fast while upload completes safely)
        syncBackupToS3(filename, { rethrow: false }).catch(() => {});
      }
    }

    gdriveReplication.uploadToGoogleDrive(archivePath).catch((gdErr) => {
      console.warn(`[BackupEngine] Google Drive replication note: ${gdErr.message}`);
      try {
        const alertEngine = require('./alertEngine');
        alertEngine
          .sendAlert(
            '❌ Google Drive Replication Failed',
            `Cloud replication to Google Drive failed for ${name}: ${gdErr.message}`,
            'error',
            'backup'
          )
          .catch(() => {});
      } catch {}
    });

    return backupRecord;
  } catch (err) {
    try {
      const alertEngine = require('./alertEngine');
      alertEngine
        .sendAlert('❌ Backup Creation Failed', `Backup archive generation failed: ${err.message}`, 'error', 'backup')
        .catch(() => {});
    } catch {}
    if (fs.existsSync(archivePath)) {
      try { fs.unlinkSync(archivePath); } catch {}
    }
    throw err;
  } finally {
    activeBackupLock = null;
    if (dbDumpResult && dbDumpResult.dumpDir) {
      dbBackupAdapter.cleanupDatabaseDumps(dbDumpResult.dumpDir);
    }
  }
}

/**
 * Register a backup archive pulled down from remote S3 storage into local SQLite ledger
 */
function registerPulledBackup(filename, { s3Key, sizeBytes }) {
  const safeFilename = path.basename(filename);
  const existing = selectBackupByFilenameStmt.get(safeFilename);
  const nowIso = new Date().toISOString();

  if (existing) {
    updateBackupS3Status(safeFilename, {
      s3Status: 'synced',
      s3Key,
      s3SyncedAt: existing.s3_synced_at || nowIso,
      s3Error: null
    });
    return formatBackupRow(selectBackupByFilenameStmt.get(safeFilename));
  }

  const backupId = randomUUID();
  const displayName = safeFilename
    .replace(/^nexus_backup_/, '')
    .replace(/_\d+\.tar\.zst(\.enc)?$/, '') || safeFilename;

  insertBackupStmt.run(
    backupId,
    safeFilename,
    displayName,
    sizeBytes || 0,
    's3_pull',
    null,
    'completed',
    Date.now(),
    JSON.stringify(['(pulled from S3)']),
    'synced',
    s3Key || safeFilename,
    nowIso,
    null
  );

  return formatBackupRow(selectBackupByFilenameStmt.get(safeFilename));
}

/**
 * Restore a backup archive into destinationPath with atomic staging, decryption, and path safety
 */
async function restoreBackup(filename, destinationPath) {
  if (!filename || typeof filename !== 'string') {
    throw new Error('Valid filename is required.');
  }

  const safeFilename = path.basename(filename);
  if (safeFilename !== filename) {
    const err = new Error('Invalid backup archive filename.');
    err.status = 403;
    throw err;
  }

  if (!safeFilename.endsWith('.tar.zst.enc') && !safeFilename.endsWith('.tar.zst')) {
    throw new Error('Invalid backup archive filename extension.');
  }

  const safeDest = validateSafePath(destinationPath, 'Destination path');

  const archivePath = path.join(backupDir, safeFilename);
  if (!fs.existsSync(archivePath)) {
    const err = new Error(`Backup archive does not exist: ${safeFilename}`);
    err.status = 404;
    throw err;
  }

  const stagingId = `nexus_restore_stage_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const stagingDir = path.join('/tmp', stagingId);

  try {
    fs.mkdirSync(stagingDir, { recursive: true, mode: 0o700 });

    if (safeFilename.endsWith('.tar.zst.enc')) {
      await runEncryptedTarExtract(archivePath, stagingDir);
    } else {
      await runLegacyTarExtract(archivePath, stagingDir);
    }

    if (!fs.existsSync(safeDest)) {
      fs.mkdirSync(safeDest, { recursive: true });
    }

    fs.cpSync(stagingDir, safeDest, { recursive: true, preserveTimestamps: true });

    return {
      success: true,
      filename: safeFilename,
      destinationPath: safeDest,
      restoredAt: Date.now()
    };
  } finally {
    if (fs.existsSync(stagingDir)) {
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch (cleanupErr) {
        console.warn(`[BackupEngine] Failed to remove staging dir ${stagingDir}:`, cleanupErr.message);
      }
    }
  }
}

/**
 * Delete a backup archive and its DB record
 */
function deleteBackup(filename) {
  if (!filename || typeof filename !== 'string') {
    throw new Error('Valid filename is required.');
  }

  const safeFilename = path.basename(filename);
  if (safeFilename !== filename) {
    throw new Error('Invalid filename for deletion.');
  }

  const existing = selectBackupByFilenameStmt.get(safeFilename);
  const archivePath = path.join(backupDir, safeFilename);
  if (fs.existsSync(archivePath)) {
    fs.unlinkSync(archivePath);
  }

  deleteBackupStmt.run(safeFilename);

  return {
    success: true,
    filename: safeFilename,
    s3Key: existing?.s3_key || null
  };
}

function formatBackupRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    filename: row.filename,
    name: row.name,
    sizeBytes: row.size_bytes,
    type: row.type,
    jobId: row.job_id,
    status: row.status,
    createdAt: row.created_at,
    paths: (() => {
      try {
        return JSON.parse(row.paths);
      } catch {
        return [row.paths];
      }
    })(),
    isEncrypted: row.filename.endsWith('.enc'),
    existsOnDisk: fs.existsSync(path.join(backupDir, row.filename)),
    s3Status: row.s3_status || 'none',
    s3Key: row.s3_key || null,
    s3SyncedAt: row.s3_synced_at || null,
    s3Error: row.s3_error || null
  };
}

/**
 * List all recorded backups
 */
function listBackups() {
  const rows = selectAllBackupsStmt.all();
  return rows.map(formatBackupRow);
}

function getBackupByFilename(filename) {
  const safeFilename = path.basename(String(filename || ''));
  if (!safeFilename || safeFilename !== filename) return null;
  return formatBackupRow(selectBackupByFilenameStmt.get(safeFilename));
}

/**
 * Get disk storage stats for backups
 */
function getStorageStats() {
  ensureBackupDir();
  const backups = listBackups();
  const totalSizeBytes = backups.reduce((acc, b) => acc + (b.sizeBytes || 0), 0);

  let freeBytes = 0;
  try {
    const statvfs = fs.statfsSync(backupDir);
    freeBytes = statvfs.bavail * statvfs.bsize;
  } catch {
    freeBytes = 50 * 1024 * 1024 * 1024;
  }

  return {
    repository: backupDir,
    backupCount: backups.length,
    totalSizeBytes,
    freeSizeBytes: freeBytes
  };
}

/**
 * Safe resolve file path for streaming download
 */
function getArchiveFilePath(filename) {
  if (!filename || typeof filename !== 'string') {
    throw new Error('Filename required.');
  }
  const safeFilename = path.basename(filename);
  if (safeFilename !== filename) {
    throw new Error('Invalid archive filename.');
  }
  const fullPath = path.join(backupDir, safeFilename);
  if (!fs.existsSync(fullPath)) {
    throw new Error('Archive not found on disk.');
  }
  return fullPath;
}

module.exports = {
  ensureBackupDir,
  initDb,
  setBackupDir,
  getBackupDir,
  getActiveBackupLock,
  validateSafePath,
  getOrCreateEncryptionKey: backupCrypto.getOrCreateEncryptionKey,
  encryptSecret: backupCrypto.encryptSecret,
  decryptSecret: backupCrypto.decryptSecret,
  createBackup,
  syncBackupToS3,
  waitForPendingS3Upload,
  updateBackupS3Status,
  registerPulledBackup,
  restoreBackup,
  deleteBackup,
  listBackups,
  getBackupByFilename,
  getStorageStats,
  getArchiveFilePath,
  runEncryptedTarCreate,
  runEncryptedTarExtract,
  runLegacyTarExtract
};
