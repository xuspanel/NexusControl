const path = require('node:path');
const crypto = require('node:crypto');
const cron = require('node-cron');
const { DatabaseSync } = require('node:sqlite');
const backupEngine = require('./backupEngine');
const s3Replication = require('./s3Replication');
const auditLogger = require('./auditLogger');
const { randomUUID } = crypto;

const dbPath = process.env.METRICS_DB_PATH || path.join(__dirname, 'metrics.db');
let db = new DatabaseSync(dbPath);

// In-memory registry of active cron tasks: Map<jobId, ScheduledTask>
const scheduledTasks = new Map();
// In-flight execution lock per jobId to prevent overlapping cron/manual triggers
const runningJobs = new Set();

let insertJobStmt;
let selectAllJobsStmt;
let selectJobByIdStmt;
let updateJobLastRunStmt;
let updateJobActiveStmt;
let deleteJobStmt;
let selectJobBackupsOldestFirstStmt;

function initDb(databaseInstance) {
  if (databaseInstance) {
    db = databaseInstance;
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS backup_jobs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      cron_schedule TEXT NOT NULL,
      target_paths TEXT NOT NULL,
      retention_limit INTEGER NOT NULL DEFAULT 7,
      created_at INTEGER NOT NULL,
      last_run INTEGER,
      next_run INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS idx_backup_jobs_active ON backup_jobs(is_active);
  `);

  insertJobStmt = db.prepare(`
    INSERT INTO backup_jobs (id, name, cron_schedule, target_paths, retention_limit, created_at, last_run, next_run, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  selectAllJobsStmt = db.prepare(`
    SELECT * FROM backup_jobs ORDER BY created_at DESC
  `);

  selectJobByIdStmt = db.prepare(`
    SELECT * FROM backup_jobs WHERE id = ?
  `);

  updateJobLastRunStmt = db.prepare(`
    UPDATE backup_jobs SET last_run = ? WHERE id = ?
  `);

  updateJobActiveStmt = db.prepare(`
    UPDATE backup_jobs SET is_active = ? WHERE id = ?
  `);

  deleteJobStmt = db.prepare(`
    DELETE FROM backup_jobs WHERE id = ?
  `);

  selectJobBackupsOldestFirstStmt = db.prepare(`
    SELECT * FROM backups WHERE job_id = ? ORDER BY created_at ASC
  `);
}

// Initialize tables
initDb();

/**
 * Enforce retention policy for a specific backup profile
 */
async function enforceRetentionPolicy(jobId, retentionLimit) {
  if (!jobId || !retentionLimit || retentionLimit < 1) return [];

  const existingBackups = selectJobBackupsOldestFirstStmt.all(jobId);
  if (existingBackups.length <= retentionLimit) {
    return [];
  }

  const overflowCount = existingBackups.length - retentionLimit;
  const toPrune = existingBackups.slice(0, overflowCount);
  const pruned = [];

  for (const b of toPrune) {
    try {
      // Wait for any in-flight S3 upload of this archive to finish before deleting locally
      await backupEngine.waitForPendingS3Upload(b.filename);

      const deleted = backupEngine.deleteBackup(b.filename);
      pruned.push(b.filename);

      // Prune remote S3 copy if the pruned archive was replicated to S3
      const remoteKey = deleted.s3Key || b.s3_key;
      if (remoteKey && s3Replication.isS3Active()) {
        try {
          await s3Replication.deleteFromS3(remoteKey);
          auditLogger.logEvent({
            action: 'BACKUP_S3_DELETE',
            user: 'system_scheduler',
            ip: '127.0.0.1',
            targetResource: remoteKey,
            payload: {
              jobId,
              filename: b.filename,
              reason: 'retention_policy_prune'
            }
          });
        } catch (s3Err) {
          console.warn(`[Scheduler] Remote S3 retention prune failed for ${remoteKey}:`, s3Err.message);
        }
      }

      // Cryptographic Audit Ledger Hook
      auditLogger.logEvent({
        action: 'BACKUP_DELETE',
        user: 'system_scheduler',
        ip: '127.0.0.1',
        targetResource: b.filename,
        payload: {
          jobId,
          retentionLimit,
          reason: 'retention_policy_prune'
        }
      });
    } catch (err) {
      console.error(`[Scheduler] Failed to prune overflow backup ${b.filename}:`, err.message);
    }
  }

  return pruned;
}

/**
 * Execute a scheduled backup job with overlap guard & S3 coordination before retention pruning
 */
async function executeJob(jobId, { fromCron = false } = {}) {
  const job = selectJobByIdStmt.get(jobId);
  if (!job) {
    console.warn(`[Scheduler] Job ${jobId} not found during scheduled trigger.`);
    return;
  }

  if (runningJobs.has(jobId)) {
    const msg = `Scheduled backup job '${job.name}' is already running.`;
    if (fromCron) {
      console.warn(`[Scheduler] Skipping overlapping cron tick: ${msg}`);
      return null;
    }
    const err = new Error(msg);
    err.status = 409;
    err.code = 'BACKUP_IN_PROGRESS';
    throw err;
  }

  const targetPaths = (() => {
    try {
      return JSON.parse(job.target_paths);
    } catch {
      return [job.target_paths];
    }
  })();

  runningJobs.add(jobId);

  try {
    // Coordinate S3 upload completion BEFORE enforcing retention policy so local archive isn't pruned mid-upload
    const backup = await backupEngine.createBackup(job.name, targetPaths, 'auto', jobId, { awaitS3: true });

    updateJobLastRunStmt.run(Date.now(), jobId);

    // Cryptographic Audit Ledger Hook
    auditLogger.logEvent({
      action: 'BACKUP_CREATE_AUTO',
      user: 'system_scheduler',
      ip: '127.0.0.1',
      targetResource: backup.filename,
      payload: {
        jobId,
        name: job.name,
        sizeBytes: backup.sizeBytes,
        paths: targetPaths,
        s3Status: backup.s3Status
      }
    });

    // Enforce retention policy after successful auto backup & S3 sync
    await enforceRetentionPolicy(jobId, job.retention_limit);

    return backup;
  } catch (err) {
    console.error(`[Scheduler] Error running automated backup for job ${job.name} (${jobId}):`, err.message);
    throw err;
  } finally {
    runningJobs.delete(jobId);
  }
}

/**
 * Register a single job with node-cron in memory
 */
function registerCronJob(job) {
  // Stop existing running task if registered
  if (scheduledTasks.has(job.id)) {
    try {
      scheduledTasks.get(job.id).stop();
    } catch {}
    scheduledTasks.delete(job.id);
  }

  if (!job.is_active) {
    return;
  }

  if (!cron.validate(job.cron_schedule)) {
    console.warn(`[Scheduler] Invalid cron schedule '${job.cron_schedule}' for job ${job.name} (${job.id})`);
    return;
  }

  const task = cron.schedule(job.cron_schedule, async () => {
    try {
      await executeJob(job.id, { fromCron: true });
    } catch (err) {
      console.error(`[Scheduler] Cron execution failed for job ${job.id}:`, err);
    }
  });

  scheduledTasks.set(job.id, task);
}

/**
 * Initialize all registered active jobs from DB
 */
function initScheduler(databaseInstance) {
  if (databaseInstance) {
    initDb(databaseInstance);
  }

  // Clear existing in-memory tasks
  for (const [id, task] of scheduledTasks.entries()) {
    try {
      task.stop();
    } catch {}
  }
  scheduledTasks.clear();

  const jobs = selectAllJobsStmt.all();
  for (const job of jobs) {
    registerCronJob(job);
  }

  // Resource Monitor state
  if (resourceMonitorTask) {
    try {
      resourceMonitorTask.stop();
    } catch {}
    resourceMonitorTask = null;
  }

  // Register 5-minute background resource monitor
  resourceMonitorTask = cron.schedule('*/5 * * * *', () => {
    checkResourceThresholds();
  });

  console.log(`[Scheduler] Initialized background backup scheduler with ${scheduledTasks.size} active cron jobs and active resource monitor.`);
}

let resourceMonitorTask = null;
let cpuAlertActive = false;
let ramAlertActive = false;

/**
 * Check host CPU and RAM against alerts_config thresholds
 * Dispatches stateful notifications (alert once on spike, alert once on recovery)
 */
function checkResourceThresholds() {
  try {
    const alertEngine = require('./alertEngine');
    const config = alertEngine.getRawAlertsConfig();
    if (!config || !config.active) return;

    const os = require('node:os');
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const ramPercent = totalMem > 0 ? Math.round((usedMem / totalMem) * 100) : 0;

    let cpuPercent = 0;
    try {
      const collector = require('./collector');
      const cpuStats = collector.getCPUStats();
      cpuPercent = Math.round(cpuStats.usage || 0);
    } catch {
      const cpus = os.cpus();
      const load1 = os.loadavg()[0] || 0;
      cpuPercent = Math.min(100, Math.round((load1 / Math.max(1, cpus.length)) * 100));
    }

    const cpuThreshold = config.cpu_threshold_percent || 90;
    const ramThreshold = config.ram_threshold_percent || 90;

    // CPU state transition check
    if (cpuPercent >= cpuThreshold) {
      if (!cpuAlertActive) {
        cpuAlertActive = true;
        alertEngine.sendAlert(
          '⚠️ High CPU Utilization Alert',
          `Host CPU usage has reached ${cpuPercent}% (configured threshold: ${cpuThreshold}%).`,
          'warning',
          'resource'
        ).catch(() => {});
      }
    } else if (cpuAlertActive) {
      cpuAlertActive = false;
      alertEngine.sendAlert(
        '✅ CPU Utilization Normal',
        `Host CPU usage has normalized to ${cpuPercent}% (below threshold ${cpuThreshold}%).`,
        'success',
        'resource'
      ).catch(() => {});
    }

    // RAM state transition check
    if (ramPercent >= ramThreshold) {
      if (!ramAlertActive) {
        ramAlertActive = true;
        alertEngine.sendAlert(
          '⚠️ High Memory Utilization Alert',
          `Host RAM usage has reached ${ramPercent}% (configured threshold: ${ramThreshold}%).`,
          'warning',
          'resource'
        ).catch(() => {});
      }
    } else if (ramAlertActive) {
      ramAlertActive = false;
      alertEngine.sendAlert(
        '✅ Memory Utilization Normal',
        `Host RAM usage has normalized to ${ramPercent}% (below threshold ${ramThreshold}%).`,
        'success',
        'resource'
      ).catch(() => {});
    }
  } catch (err) {
    console.warn('[Scheduler] Resource monitor error:', err.message);
  }
}

/**
 * Create a new scheduled backup profile
 */
function createJob(name, cronSchedule, targetPaths, retentionLimit = 7) {
  if (!name || typeof name !== 'string') {
    throw new Error('Job name is required.');
  }

  if (!cronSchedule || !cron.validate(cronSchedule)) {
    throw new Error(`Invalid cron schedule expression: '${cronSchedule}'`);
  }

  if (!Array.isArray(targetPaths) || targetPaths.length === 0) {
    throw new Error('At least one valid target path is required.');
  }

  // Verify all target paths are safe and exist
  const fs = require('node:fs');
  const validatedPaths = [];
  for (const p of targetPaths) {
    const safePath = backupEngine.validateSafePath(p, 'Target path');
    if (!fs.existsSync(safePath)) {
      throw new Error(`Target path does not exist: ${safePath}`);
    }
    validatedPaths.push(safePath);
  }
  targetPaths = validatedPaths;

  const safeRetention = Math.max(1, Math.min(100, parseInt(retentionLimit, 10) || 7));
  const id = randomUUID();
  const now = Date.now();

  insertJobStmt.run(
    id,
    name.trim(),
    cronSchedule.trim(),
    JSON.stringify(targetPaths),
    safeRetention,
    now,
    null,
    null,
    1
  );

  const job = {
    id,
    name: name.trim(),
    cron_schedule: cronSchedule.trim(),
    target_paths: JSON.stringify(targetPaths),
    retention_limit: safeRetention,
    created_at: now,
    last_run: null,
    next_run: null,
    is_active: 1
  };

  registerCronJob(job);

  return {
    id,
    name: job.name,
    cronSchedule: job.cron_schedule,
    targetPaths,
    retentionLimit: safeRetention,
    createdAt: now,
    lastRun: null,
    isActive: true
  };
}

/**
 * Delete a scheduled job
 */
function deleteJob(jobId) {
  if (scheduledTasks.has(jobId)) {
    try {
      scheduledTasks.get(jobId).stop();
    } catch {}
    scheduledTasks.delete(jobId);
  }

  deleteJobStmt.run(jobId);
  return { success: true, id: jobId };
}

/**
 * Toggle active state of a job
 */
function toggleJob(jobId, isActive) {
  const numericActive = isActive ? 1 : 0;
  updateJobActiveStmt.run(numericActive, jobId);

  const job = selectJobByIdStmt.get(jobId);
  if (job) {
    registerCronJob(job);
  }

  return { success: true, id: jobId, isActive: !!numericActive };
}

/**
 * List all backup jobs
 */
function listJobs() {
  const rows = selectAllJobsStmt.all();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    cronSchedule: row.cron_schedule,
    targetPaths: (() => {
      try {
        return JSON.parse(row.target_paths);
      } catch {
        return [row.target_paths];
      }
    })(),
    retentionLimit: row.retention_limit,
    createdAt: row.created_at,
    lastRun: row.last_run,
    isActive: !!row.is_active
  }));
}

/**
 * Get count of active jobs in memory
 */
function getActiveTaskCount() {
  return scheduledTasks.size;
}

function getResourceAlertStates() {
  return { cpuAlertActive, ramAlertActive };
}

function resetResourceAlertStates() {
  cpuAlertActive = false;
  ramAlertActive = false;
}

module.exports = {
  initDb,
  initScheduler,
  registerCronJob,
  createJob,
  deleteJob,
  toggleJob,
  listJobs,
  executeJob,
  enforceRetentionPolicy,
  getActiveTaskCount,
  checkResourceThresholds,
  getResourceAlertStates,
  resetResourceAlertStates
};
