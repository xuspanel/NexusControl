const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');

const DEFAULT_DUMP_DIR = path.join(os.tmpdir(), 'nexus_db_dumps');

/**
 * Check if a systemd unit is currently active (zero shell interpolation)
 */
function isSystemdServiceActive(serviceName) {
  try {
    const status = execFileSync('systemctl', ['is-active', serviceName], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    return status === 'active';
  } catch {
    return false;
  }
}

/**
 * Detect running database engines via native Unix domain sockets & systemd
 */
function detectDatabases() {
  const mysqlSockets = [
    '/var/run/mysqld/mysqld.sock',
    '/run/mysqld/mysqld.sock',
    '/tmp/mysql.sock'
  ];
  const mysqlSocketFound = mysqlSockets.some((s) => {
    try {
      return fs.existsSync(s);
    } catch {
      return false;
    }
  });
  const mysqlServiceActive =
    isSystemdServiceActive('mysql') ||
    isSystemdServiceActive('mysqld') ||
    isSystemdServiceActive('mariadb');
  const isMysqlActive = mysqlSocketFound || mysqlServiceActive;

  const pgSockets = [
    '/var/run/postgresql/.s.PGSQL.5432',
    '/run/postgresql/.s.PGSQL.5432',
    '/tmp/.s.PGSQL.5432'
  ];
  let pgSocketFound = pgSockets.some((s) => {
    try {
      return fs.existsSync(s);
    } catch {
      return false;
    }
  });

  if (!pgSocketFound && fs.existsSync('/var/run/postgresql')) {
    try {
      const files = fs.readdirSync('/var/run/postgresql');
      pgSocketFound = files.some((f) => f.startsWith('.s.PGSQL.'));
    } catch {}
  }

  const pgServiceActive = isSystemdServiceActive('postgresql');
  const isPostgresActive = pgSocketFound || pgServiceActive;

  return {
    mysql: isMysqlActive,
    postgres: isPostgresActive
  };
}

/**
 * Stream a native process's stdout directly to a file with timeout & zero shell interpolation
 */
function streamCommandToFile(bin, args, outFilePath, timeoutMs = 300000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const outStream = fs.createWriteStream(outFilePath, { mode: 0o600 });

    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { proc.kill('SIGTERM'); } catch {}
      try { outStream.destroy(); } catch {}
      reject(new Error(`${bin} timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    const finishError = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { proc.kill('SIGTERM'); } catch {}
      try { outStream.destroy(); } catch {}
      reject(err);
    };

    proc.stderr.on('data', (chunk) => {
      if (stderr.length < 4096) stderr += chunk.toString();
    });

    proc.on('error', (err) => finishError(new Error(`Failed to spawn ${bin}: ${err.message}`)));
    outStream.on('error', (err) => finishError(new Error(`Failed writing ${outFilePath}: ${err.message}`)));

    proc.stdout.pipe(outStream);

    let exitCode = null;
    let streamFinished = false;

    const maybeResolve = () => {
      if (settled || exitCode === null || !streamFinished) return;
      settled = true;
      clearTimeout(timer);
      if (exitCode === 0) {
        resolve();
      } else {
        reject(new Error(`${bin} exited with code ${exitCode}: ${stderr.trim() || 'unknown error'}`));
      }
    };

    proc.on('close', (code) => {
      exitCode = code;
      if (code !== 0) {
        outStream.end();
      }
      maybeResolve();
    });

    outStream.on('finish', () => {
      streamFinished = true;
      maybeResolve();
    });
  });
}

/**
 * Dump detected active databases into a unique per-run temp directory (mode 0700)
 */
async function performDatabaseDumps(customDumpDir = null) {
  const dbs = detectDatabases();
  if (!dbs.mysql && !dbs.postgres) {
    return { dumped: [], warnings: [], dumpDir: null };
  }

  const dumpDir =
    customDumpDir ||
    path.join(os.tmpdir(), `nexus_db_dumps_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);

  try {
    fs.mkdirSync(dumpDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dumpDir, 0o700);
  } catch (err) {
    const warnMsg = `Failed to initialize DB dump directory ${dumpDir}: ${err.message}`;
    console.error(`[DBAdapter] ${warnMsg}`);
    return { dumped: [], warnings: [warnMsg], dumpDir: null };
  }

  const dumped = [];
  const warnings = [];

  if (dbs.mysql) {
    const mysqlDumpFile = path.join(dumpDir, 'mysql_dump.sql');
    try {
      await streamCommandToFile('mysqldump', ['--all-databases', '--routines', '--events'], mysqlDumpFile);
      dumped.push('mysql');
    } catch (err) {
      const msg = `MySQL/MariaDB dump failed: ${err.message}`;
      console.warn(`[DBAdapter] ${msg}`);
      warnings.push(msg);
      if (fs.existsSync(mysqlDumpFile)) {
        try { fs.unlinkSync(mysqlDumpFile); } catch {}
      }
    }
  }

  if (dbs.postgres) {
    const pgDumpFile = path.join(dumpDir, 'postgres_dump.sql');
    try {
      try {
        await streamCommandToFile('sudo', ['-u', 'postgres', 'pg_dumpall'], pgDumpFile);
      } catch {
        await streamCommandToFile('pg_dumpall', [], pgDumpFile);
      }
      dumped.push('postgres');
    } catch (err) {
      const msg = `PostgreSQL dump failed: ${err.message}`;
      console.warn(`[DBAdapter] ${msg}`);
      warnings.push(msg);
      if (fs.existsSync(pgDumpFile)) {
        try { fs.unlinkSync(pgDumpFile); } catch {}
      }
    }
  }

  if (dumped.length === 0) {
    cleanupDatabaseDumps(dumpDir);
    return { dumped: [], warnings, dumpDir: null };
  }

  return {
    dumped,
    warnings,
    dumpDir
  };
}

/**
 * Remove temporary database dumps
 */
function cleanupDatabaseDumps(dumpDir = DEFAULT_DUMP_DIR) {
  if (!dumpDir || !fs.existsSync(dumpDir)) return;
  try {
    fs.rmSync(dumpDir, { recursive: true, force: true });
  } catch (err) {
    console.warn(`[DBAdapter] Failed to clean up ${dumpDir}:`, err.message);
  }
}

module.exports = {
  detectDatabases,
  performDatabaseDumps,
  cleanupDatabaseDumps,
  DEFAULT_DUMP_DIR
};
