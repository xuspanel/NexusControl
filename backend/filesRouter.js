const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { spawn } = require('node:child_process');
const multer = require('multer');
const files = require('./files');
const trash = require('./trash');
const archive = require('./archive');
const uploadEngine = require('./upload');
const tasks = require('./tasks');
const auditLogger = require('./auditLogger');

const router = express.Router();
const uploadMem = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 100 * 1024 * 1024,
    fieldSize: 100 * 1024 * 1024
  }
});

function isPathInside(target, allowed) {
  const normTarget = path.resolve('/', target);
  const normAllowed = path.resolve('/', allowed);
  if (normAllowed === '/') return true;
  return normTarget === normAllowed || normTarget.startsWith(normAllowed.endsWith('/') ? normAllowed : normAllowed + '/');
}

// Strict File System Jail and Path Traversal Guard
function enforceDirectoryJail(req, res, next) {
  const isCustom = req.user?.role === 'custom';

  const candidatePaths = [];
  if (typeof req.query.path === 'string') candidatePaths.push(req.query.path);
  if (typeof req.query.target === 'string') candidatePaths.push(req.query.target);
  if (typeof req.query.destination === 'string') candidatePaths.push(req.query.destination);
  if (typeof req.query.file === 'string') candidatePaths.push(req.query.file);
  if (typeof req.query.dir === 'string') candidatePaths.push(req.query.dir);
  if (typeof req.query.query === 'string' && req.path === '/autocomplete') {
    const rawQ = req.query.query.trim();
    const lastSlash = rawQ.lastIndexOf('/');
    const baseDir = lastSlash >= 0 ? rawQ.substring(0, lastSlash + 1) : '/';
    candidatePaths.push(baseDir || '/');
  }

  if (req.body) {
    if (typeof req.body.path === 'string') candidatePaths.push(req.body.path);
    if (typeof req.body.target === 'string') candidatePaths.push(req.body.target);
    if (typeof req.body.source === 'string') candidatePaths.push(req.body.source);
    if (typeof req.body.destination === 'string') candidatePaths.push(req.body.destination);
    if (typeof req.body.destinationDir === 'string') candidatePaths.push(req.body.destinationDir);
    if (typeof req.body.dir === 'string') candidatePaths.push(req.body.dir);
    if (typeof req.body.from === 'string') candidatePaths.push(req.body.from);
    if (typeof req.body.to === 'string') candidatePaths.push(req.body.to);
    if (Array.isArray(req.body.paths)) {
      for (const p of req.body.paths) {
        if (typeof p === 'string') candidatePaths.push(p);
      }
    }
    if (Array.isArray(req.body.sources)) {
      for (const p of req.body.sources) {
        if (typeof p === 'string') candidatePaths.push(p);
      }
    }
  }

  // If custom user accesses directory listing without explicit query, default to root check
  if (isCustom && candidatePaths.length === 0 && req.path === '/list') {
    candidatePaths.push('/');
  }

  if (isCustom) {
    const allowedDirs = req.user?.granular_policies?.resources?.allowed_directories || [];

    for (const target of candidatePaths) {
      if (target.includes('\0')) {
        auditLogger.logEvent({
          action: 'SECURITY_VIOLATION',
          user: req.user?.username || 'unknown',
          ip: req.clientIp || req.ip,
          userAgent: req.headers['user-agent'],
          targetResource: target,
          payload: { reason: 'NULL_BYTE_INJECTION', requestedPath: target }
        });
        return res.status(400).json({ error: 'Null byte injection detected in path.' });
      }

      const normalized = path.resolve('/', target);
      const isTraversal = target.includes('..');
      const isAllowed = allowedDirs.length > 0 && allowedDirs.some(allowed => isPathInside(normalized, allowed));

      if (isTraversal || !isAllowed) {
        auditLogger.logEvent({
          action: 'SECURITY_VIOLATION',
          user: req.user?.username || 'unknown',
          ip: req.clientIp || req.ip,
          userAgent: req.headers['user-agent'],
          targetResource: target,
          payload: {
            reason: isTraversal ? 'PATH_TRAVERSAL_ATTEMPT' : 'DIRECTORY_JAILBREAK_ATTEMPT',
            requestedPath: target,
            resolvedPath: normalized,
            allowedDirectories: allowedDirs
          }
        });
        return res.status(403).json({
          error: 'Forbidden: Path outside allowed directory policy.',
          requestedPath: target,
          allowedDirectories: allowedDirs
        });
      }
    }
  } else {
    // Non-custom users (superadmin, operator)
    for (const target of candidatePaths) {
      if (target.includes('\0')) {
        return res.status(400).json({ error: 'Null byte injection detected in path.' });
      }
      if (target.includes('..')) {
        return res.status(403).json({ error: 'Path traversal forbidden: relative parent traversal ("..") is blocked.' });
      }
      const normalized = path.resolve('/', target);
      if (normalized === '/etc/shadow' || normalized === '/etc/gshadow') {
        return res.status(403).json({ error: 'Access to system authentication files is strictly forbidden.' });
      }
    }
  }

  next();
}

router.use(enforceDirectoryJail);

// 1. List directory
router.get('/list', async (req, res) => {
  try {
    const dirPath = req.query.path || '/';
    const showHidden = req.query.showHidden === 'true';
    const data = await files.listDirectory(dirPath, showHidden);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 1a. Item Stat / Details Metadata
router.get('/stat', async (req, res) => {
  try {
    const targetPath = req.query.path;
    if (!targetPath || typeof targetPath !== 'string' || !targetPath.trim()) {
      return res.status(400).json({ error: 'path query parameter is required.' });
    }
    const data = await files.getItemStat(targetPath);
    res.json(data);
  } catch (err) {
    if (err.code === 'ENOENT') {
      return res.status(404).json({ error: 'File or directory not found.' });
    }
    if (err.code === 'EACCES' || err.code === 'EPERM') {
      return res.status(403).json({ error: 'Permission denied reading metadata.' });
    }
    res.status(500).json({ error: err.message });
  }
});

// 1a-2. On-Demand Folder Size Calculation (du -sb with 15s timeout & disconnect abort)
router.get('/folder-size', async (req, res) => {
  const targetPath = req.query.path;
  if (!targetPath || typeof targetPath !== 'string' || !targetPath.trim()) {
    return res.status(400).json({ error: 'path query parameter is required.' });
  }

  let activeChild = null;
  let clearChildTimer = null;
  let clientClosed = false;

  const abortScan = () => {
    if (res.writableEnded) return;
    clientClosed = true;
    if (clearChildTimer) clearChildTimer();
    if (activeChild && !activeChild.killed) {
      try {
        activeChild.kill('SIGTERM');
      } catch {}
    }
  };

  req.on('aborted', abortScan);
  res.on('close', abortScan);

  try {
    const data = await files.calculateFolderSize(targetPath, {
      timeoutMs: 15000,
      onChild: (child, clearTimerFn) => {
        activeChild = child;
        clearChildTimer = clearTimerFn;
        if (clientClosed && !child.killed) {
          try {
            child.kill('SIGTERM');
          } catch {}
        }
      }
    });
    if (!clientClosed && !res.headersSent) {
      res.json(data);
    }
  } catch (err) {
    if (clientClosed || res.headersSent) return;
    if (err.code === 'ENOENT') {
      return res.status(404).json({ error: 'Directory not found.' });
    }
    if (err.status === 400) {
      return res.status(400).json({ error: err.message });
    }
    if (err.status === 408 || err.code === 'ETIMEDOUT') {
      return res.status(408).json({ error: 'Folder is too large to calculate within 15s' });
    }
    if (err.code === 'EACCES' || err.code === 'EPERM') {
      return res.status(403).json({ error: 'Permission denied calculating folder size.' });
    }
    res.status(500).json({ error: err.message });
  } finally {
    req.off('aborted', abortScan);
    res.off('close', abortScan);
  }
});

// 1b. Path Autocomplete (Directories only)
router.get('/autocomplete', async (req, res) => {
  try {
    const rawQuery = (req.query.query || '').trim();
    const type = req.query.type === 'all' ? 'all' : 'dir';
    if (rawQuery.includes('\0')) {
      return res.status(400).json({ error: 'Null byte injection detected in path.' });
    }
    if (rawQuery.includes('..')) {
      return res.status(403).json({ error: 'Path traversal forbidden: relative parent traversal ("..") is blocked.' });
    }

    const cleanQuery = rawQuery.startsWith('/') ? rawQuery : '/' + rawQuery;
    const lastSlash = cleanQuery.lastIndexOf('/');
    let baseDir = cleanQuery.substring(0, lastSlash + 1);
    let prefix = cleanQuery.substring(lastSlash + 1);

    baseDir = path.resolve('/', baseDir || '/');

    if (baseDir === '/etc/shadow' || baseDir === '/etc/gshadow') {
      return res.status(403).json({ error: 'Access to system authentication files is strictly forbidden.' });
    }

    // Enforce FGAC for custom role
    if (req.user?.role === 'custom') {
      const allowedDirs = req.user?.granular_policies?.resources?.allowed_directories || [];
      const isAllowed = allowedDirs.length > 0 && allowedDirs.some((allowed) => isPathInside(baseDir, allowed));
      if (!isAllowed) {
        return res.status(403).json({
          error: 'Forbidden: Path outside allowed directory policy.',
          requestedPath: baseDir,
          allowedDirectories: allowedDirs
        });
      }
    }

    const matches = await files.autocompleteDirectories(baseDir, prefix, type);
    res.json(matches);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. Read file content (Text or Hex view)
router.get('/read', async (req, res) => {
  try {
    const filePath = req.query.path;
    const forceHex = req.query.hex === 'true';
    if (!filePath) return res.status(400).json({ error: 'path is required.' });

    const data = await files.readFileContent(filePath, 2 * 1024 * 1024, forceHex);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Save / Write file content with strict safety guardrails
const handleSaveFile = async (req, res) => {
  try {
    const { path: filePath, content } = req.body || {};
    if (!filePath) return res.status(400).json({ error: 'path is required.' });
    if (content === undefined) {
      return res.status(400).json({ error: 'Content is required and cannot be undefined.' });
    }
    const data = await files.writeFileContent(filePath, content);
    auditLogger.logEvent({
      action: 'FILE_WRITE',
      user: req.user?.username || 'root',
      ip: req.clientIp || req.ip,
      userAgent: req.headers['user-agent'],
      targetResource: filePath,
      payload: { size: typeof content === 'string' ? content.length : 0 }
    });
    res.json(data);
  } catch (err) {
    console.error('[SAVE FILE ERROR]', err);
    res.status(500).json({ error: err.message });
  }
};

router.post('/save', handleSaveFile);
router.post('/write', handleSaveFile);

// 3b. Authenticated File Download
router.get('/download', async (req, res) => {
  try {
    const filePath = req.query.path;
    if (!filePath) return res.status(400).json({ error: 'path is required.' });
    const normPath = files.sanitizePath(filePath);
    const stat = await fsp.stat(normPath);
    if (stat.isDirectory()) {
      return res.status(400).json({ error: 'Cannot download a directory directly. Compress to archive first.' });
    }
    const fileName = path.basename(normPath);
    res.download(normPath, fileName);
  } catch (err) {
    console.error('[DOWNLOAD ERROR]', err);
    res.status(500).json({ error: err.message });
  }
});

// 3c. Authenticated Batch Download (Streams .zip if zip binary available, otherwise .tar.gz)
router.post('/download-batch', async (req, res) => {
  try {
    const { paths } = req.body || {};
    if (!Array.isArray(paths) || paths.length === 0) {
      return res.status(400).json({ error: 'paths array is required.' });
    }

    const normPaths = [];
    for (const raw of paths) {
      if (typeof raw !== 'string' || !raw.trim()) continue;
      const norm = files.sanitizePath(raw);
      await fsp.lstat(norm); // Verify existence before streaming
      normPaths.push(norm);
    }

    if (normPaths.length === 0) {
      return res.status(400).json({ error: 'No valid paths provided.' });
    }

    // Compute common parent directory
    const dirSegmentsList = normPaths.map((p) => {
      const parent = path.dirname(p);
      return parent === '/' ? [] : parent.split('/').filter(Boolean);
    });
    let commonLen = dirSegmentsList[0].length;
    for (let i = 1; i < dirSegmentsList.length; i++) {
      let j = 0;
      while (j < commonLen && j < dirSegmentsList[i].length && dirSegmentsList[i][j] === dirSegmentsList[0][j]) {
        j++;
      }
      commonLen = j;
    }
    const commonParent = commonLen === 0 ? '/' : '/' + dirSegmentsList[0].slice(0, commonLen).join('/');
    const relPaths = normPaths.map((p) => path.relative(commonParent, p) || path.basename(p));

    const zipBin = ['/usr/bin/zip', '/bin/zip'].find((bin) => fs.existsSync(bin));
    const useZip = Boolean(zipBin);
    const baseName = normPaths.length === 1 ? path.basename(normPaths[0]) : `nexus-bundle-${normPaths.length}-items`;
    const safeBase = baseName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const filename = useZip ? `${safeBase}.zip` : `${safeBase}.tar.gz`;

    res.setHeader('Content-Type', useZip ? 'application/zip' : 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Archive-Filename', filename);

    const proc = useZip
      ? spawn(zipBin, ['-q', '-r', '-', ...relPaths], { cwd: commonParent })
      : spawn('tar', ['-czf', '-', ...relPaths], { cwd: commonParent });

    proc.stdout.pipe(res);

    let stderrBuf = '';
    proc.stderr.on('data', (chunk) => {
      if (stderrBuf.length < 2048) stderrBuf += chunk.toString();
    });

    proc.on('error', (err) => {
      console.error('[BATCH DOWNLOAD SPAWN ERROR]', err);
      if (!res.headersSent) {
        res.status(500).json({ error: err.message });
      } else {
        res.end();
      }
    });

    proc.on('close', (code) => {
      if (code !== 0 && !res.headersSent) {
        res.status(500).json({ error: stderrBuf.trim() || `Archive stream failed (exit ${code})` });
      }
    });

    req.on('close', () => {
      if (!proc.killed) {
        try { proc.kill('SIGTERM'); } catch {}
      }
    });
  } catch (err) {
    if (err.code === 'ENOENT') {
      return res.status(404).json({ error: 'One or more selected items could not be found.' });
    }
    console.error('[BATCH DOWNLOAD ERROR]', err);
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    }
  }
});

// 4. Create empty file
router.post('/create', async (req, res) => {
  try {
    const { path: parentPath, name } = req.body;
    if (!parentPath || !name) return res.status(400).json({ error: 'path and name are required.' });
    const data = await files.createFile(parentPath, name);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 5. Create directory
router.post('/mkdir', async (req, res) => {
  try {
    const { path: parentPath, name } = req.body;
    if (!parentPath || !name) return res.status(400).json({ error: 'path and name are required.' });
    const data = await files.createDirectory(parentPath, name);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 6. Rename item
router.post('/rename', async (req, res) => {
  try {
    const { oldPath, newName } = req.body;
    if (!oldPath || !newName) return res.status(400).json({ error: 'oldPath and newName are required.' });
    const data = await files.renameItem(oldPath, newName);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 7. Duplicate item
router.post('/duplicate', async (req, res) => {
  try {
    const { path: targetPath } = req.body;
    if (!targetPath) return res.status(400).json({ error: 'path is required.' });
    const data = await files.duplicateItem(targetPath);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8. Chmod permissions (supports single `path` or batch `paths` array)
router.post('/chmod', async (req, res) => {
  try {
    const { path: targetPath, paths, mode, recursive } = req.body || {};
    const targetList = Array.isArray(paths) && paths.length > 0
      ? paths.filter((p) => typeof p === 'string' && p.trim())
      : (targetPath ? [targetPath] : []);

    if (targetList.length === 0 || mode === undefined) {
      return res.status(400).json({ error: 'path (or paths array) and mode are required.' });
    }

    const results = [];
    for (const p of targetList) {
      results.push(await files.chmodItem(p, mode, !!recursive));
    }

    auditLogger.logEvent({
      action: 'FILE_CHMOD',
      user: req.user?.username || 'root',
      ip: req.clientIp || req.ip,
      userAgent: req.headers['user-agent'],
      targetResource: targetList.join(', '),
      payload: { mode, recursive: !!recursive, count: targetList.length }
    });

    if (targetList.length === 1 && !Array.isArray(paths)) {
      return res.json(results[0]);
    }
    res.json({ success: true, count: results.length, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 9. Conflict dry-run check
router.post('/conflicts', (req, res) => {
  try {
    const { sources, destinationDir } = req.body;
    if (!Array.isArray(sources) || !destinationDir) {
      return res.status(400).json({ error: 'sources array and destinationDir are required.' });
    }
    const conflicts = files.checkConflicts(sources, destinationDir);
    res.json({ hasConflicts: conflicts.length > 0, conflicts });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 10. Copy items
router.post('/copy', async (req, res) => {
  try {
    const { sources, destinationDir, resolution } = req.body;
    if (!Array.isArray(sources) || !destinationDir) {
      return res.status(400).json({ error: 'sources array and destinationDir are required.' });
    }

    const conflicts = files.checkConflicts(sources, destinationDir);
    if (conflicts.length > 0 && !resolution) {
      return res.status(409).json({ error: 'File conflict detected', conflicts });
    }

    const data = await files.copyItems(sources, destinationDir, resolution);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 10b. Move conflict & invalid move check
router.post('/move/check', async (req, res) => {
  try {
    const { sources, destination, destinationDir } = req.body || {};
    const dest = destination || destinationDir;

    if (!Array.isArray(sources) || typeof dest !== 'string' || !dest.trim()) {
      return res.status(400).json({ error: 'sources array and destination string are required.' });
    }

    const normDest = files.sanitizePath(dest);
    const conflicts = [];
    const invalidMoves = [];

    for (const src of sources) {
      if (typeof src !== 'string' || !src.trim()) continue;
      const normSrc = files.sanitizePath(src);
      const baseName = path.basename(normSrc);

      // Self-drop: moving onto itself or moving to its current parent directory
      if (normSrc === normDest || path.dirname(normSrc) === normDest) {
        invalidMoves.push(normSrc);
        continue;
      }

      // Check if moving a folder into its own descendant
      if (normDest.startsWith(normSrc.endsWith('/') ? normSrc : normSrc + '/')) {
        invalidMoves.push(normSrc);
        continue;
      }

      // Check if target already exists in destination
      const targetPath = path.join(normDest, baseName);
      if (fs.existsSync(targetPath)) {
        conflicts.push(baseName);
      }
    }

    res.json({ conflicts, invalidMoves });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 11. Move items
router.post('/move', async (req, res) => {
  try {
    const { sources, destination, destinationDir, conflictStrategy, resolution } = req.body || {};
    const dest = destination || destinationDir;
    const strategy = conflictStrategy || resolution || 'overwrite';

    if (!Array.isArray(sources) || !dest) {
      return res.status(400).json({ error: 'sources array and destination are required.' });
    }

    const normDest = files.sanitizePath(dest);
    for (const src of sources) {
      const normSrc = files.sanitizePath(src);
      if (normSrc === normDest || normDest.startsWith(normSrc.endsWith('/') ? normSrc : normSrc + '/')) {
        return res.status(400).json({ error: `Cannot move '${normSrc}' into itself or its descendant.` });
      }
    }

    const conflicts = files.checkConflicts(sources, normDest);
    if (conflicts.length > 0 && !conflictStrategy && !resolution) {
      return res.status(409).json({ error: 'File conflict detected', conflicts });
    }

    const data = await files.moveItems(sources, normDest, strategy);

    auditLogger.logEvent({
      action: 'FILE_MOVE',
      user: req.user?.username || 'root',
      ip: req.clientIp || req.ip,
      userAgent: req.headers['user-agent'],
      targetResource: normDest,
      payload: { sources, destination: normDest, conflictStrategy: strategy }
    });

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 12. Deletion Routing
// POST /api/files/trash - Move items to Trash
router.post('/trash', async (req, res) => {
  try {
    const { paths } = req.body;
    if (!Array.isArray(paths) || paths.length === 0) {
      return res.status(400).json({ error: 'paths array is required.' });
    }
    const data = await trash.moveToTrash(paths);
    auditLogger.logEvent({
      action: 'FILE_TRASH',
      user: req.user?.username || 'root',
      ip: req.clientIp || req.ip,
      userAgent: req.headers['user-agent'],
      targetResource: paths.join(', '),
      payload: { paths }
    });
    res.json({ success: true, trashed: data });
  } catch (err) {
    console.error('[TRASH ROUTE ERROR]', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/files - Permanent delete
router.delete('/', async (req, res) => {
  try {
    let paths = req.body?.paths;
    if (!paths && req.query?.path) {
      paths = [req.query.path];
    }
    if (!Array.isArray(paths) || paths.length === 0) {
      return res.status(400).json({ error: 'paths array is required.' });
    }
    const data = await files.deletePermanent(paths);
    auditLogger.logEvent({
      action: 'FILE_DELETE_PERMANENT',
      user: req.user?.username || 'root',
      ip: req.clientIp || req.ip,
      userAgent: req.headers['user-agent'],
      targetResource: paths.join(', '),
      payload: { paths }
    });
    res.json(data);
  } catch (err) {
    console.error('[PERMANENT DELETE ROUTE ERROR]', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/files/delete & POST /api/files/delete (compatibility aliases)
const handleDelete = async (req, res) => {
  try {
    const { paths, permanent } = req.body || {};
    if (!Array.isArray(paths) || paths.length === 0) {
      return res.status(400).json({ error: 'paths array is required.' });
    }

    if (permanent) {
      const data = await files.deletePermanent(paths);
      auditLogger.logEvent({
        action: 'FILE_DELETE_PERMANENT',
        user: req.user?.username || 'root',
        ip: req.clientIp || req.ip,
        userAgent: req.headers['user-agent'],
        targetResource: paths.join(', '),
        payload: { paths }
      });
      res.json(data);
    } else {
      const data = await trash.moveToTrash(paths);
      auditLogger.logEvent({
        action: 'FILE_TRASH',
        user: req.user?.username || 'root',
        ip: req.clientIp || req.ip,
        userAgent: req.headers['user-agent'],
        targetResource: paths.join(', '),
        payload: { paths }
      });
      res.json({ success: true, trashed: data });
    }
  } catch (err) {
    console.error('[DELETE ROUTE ERROR]', err);
    res.status(500).json({ error: err.message });
  }
};

router.post('/delete', handleDelete);
router.delete('/delete', handleDelete);

// 13. Trash Bin operations
router.get('/trash', async (req, res) => {
  try {
    const items = await trash.listTrash();
    res.json(items);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/trash/restore', async (req, res) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ error: 'ids array is required.' });
    }
    const restored = await trash.restoreFromTrash(ids);
    res.json({ success: true, restored });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/trash/empty', async (req, res) => {
  try {
    await trash.emptyTrash();
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/trash/delete', async (req, res) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ error: 'ids array is required.' });
    }
    await trash.deleteFromTrashPermanent(ids);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 14. Archive operations
router.post('/archive', async (req, res) => {
  try {
    const { targetFile, sources, format } = req.body;
    if (!targetFile || !Array.isArray(sources) || sources.length === 0) {
      return res.status(400).json({ error: 'targetFile and sources are required.' });
    }
    const result = await archive.createArchive(targetFile, sources, format || 'tar.gz');
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/extract', async (req, res) => {
  try {
    const archivePath = req.body.archivePath || req.body.archiveFile || req.body.path;
    const targetDir = req.body.targetDir || req.body.destinationDir || req.body.destination || req.body.dest;
    if (!archivePath) {
      return res.status(400).json({ error: 'archivePath or archiveFile is required.' });
    }
    const finalTargetDir = targetDir || path.dirname(path.resolve(path.normalize(archivePath)));
    const result = await archive.extractArchive(archivePath, finalTargetDir);
    auditLogger.logEvent({
      action: 'ARCHIVE_EXTRACT',
      user: req.user?.username || 'root',
      ip: req.clientIp || req.ip,
      userAgent: req.headers['user-agent'],
      targetResource: archivePath,
      payload: { destination: finalTargetDir, result }
    });
    res.json(result);
  } catch (err) {
    console.error('[EXTRACT ROUTE ERROR]', err);
    res.status(500).json({ error: err.message });
  }
});

// 15. Storage Mounts
router.get('/mounts', (req, res) => {
  try {
    const mounts = files.getMounts();
    res.json(mounts);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 16. Search (Filename and Content Search)
router.get('/search', async (req, res) => {
  try {
    const rawPath = typeof req.query.path === 'string' ? req.query.path : '/';
    const query = typeof req.query.query === 'string' ? req.query.query.trim() : '';

    if (!query) {
      return res.status(400).json({ error: 'query parameter is required and cannot be empty.' });
    }
    if (query.includes('\0') || rawPath.includes('\0')) {
      return res.status(400).json({ error: 'Null byte injection detected in path or query.' });
    }
    if (rawPath.includes('..')) {
      return res.status(403).json({ error: 'Path traversal forbidden: relative parent traversal ("..") is blocked.' });
    }

    const normPath = files.sanitizePath(rawPath);
    if (normPath === '/etc/shadow' || normPath === '/etc/gshadow') {
      return res.status(403).json({ error: 'Access to system authentication files is strictly forbidden.' });
    }

    const isRecursive = req.query.recursive === 'true' || req.query.recursive === true;
    const isContent = req.query.content === 'true' || req.query.content === true;

    const items = await files.searchFiles(normPath, query, {
      recursive: isRecursive,
      content: isContent,
      maxResults: 200,
      timeoutMs: 5000
    });

    res.json({
      currentPath: normPath,
      items,
      totalCount: items.length
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/search', async (req, res) => {
  try {
    const { baseDir, query, contentSearch, isRegex, maxResults } = req.body;
    if (!query) return res.status(400).json({ error: 'query is required.' });
    const results = await files.searchFiles(baseDir || '/', query, !!contentSearch, !!isRegex, maxResults || 100);
    res.json(results);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 17. Background Tasks
router.get('/tasks', (req, res) => {
  res.json(tasks.getAllTasks());
});

router.get('/tasks/:id', (req, res) => {
  const task = tasks.getTask(req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  res.json(task);
});

// 18. Chunked Uploads
router.post('/upload/chunk', (req, res, next) => {
  uploadMem.single('chunk')(req, res, (err) => {
    if (err) {
      console.error('[UPLOAD CHUNK MULTER ERROR]', err);
      return res.status(500).json({ error: `Upload error: ${err.message}` });
    }
    next();
  });
}, async (req, res) => {
  try {
    const uploadId = req.body.uploadId || req.body.fileId;
    const chunkIndex = req.body.chunkIndex;
    if (!uploadId || chunkIndex === undefined || !req.file) {
      return res.status(400).json({ error: 'uploadId (or fileId), chunkIndex, and chunk file are required.' });
    }
    const result = await uploadEngine.saveChunk(uploadId, parseInt(chunkIndex, 10), req.file.buffer);
    res.json(result);
  } catch (err) {
    console.error('[UPLOAD CHUNK SAVE ERROR]', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/upload/status', async (req, res) => {
  try {
    const uploadId = req.query.uploadId || req.query.fileId;
    if (!uploadId) return res.status(400).json({ error: 'uploadId or fileId is required.' });
    const uploadedChunks = await uploadEngine.getUploadedChunks(uploadId);
    res.json({ uploadId, uploadedChunks });
  } catch (err) {
    console.error('[UPLOAD STATUS ERROR]', err);
    res.status(500).json({ error: err.message });
  }
});

const handleAssemble = async (req, res) => {
  try {
    const uploadId = req.body.uploadId || req.body.fileId;
    const { targetDir, fileName, totalChunks } = req.body;
    if (!uploadId || !targetDir || !fileName || !totalChunks) {
      return res.status(400).json({ error: 'uploadId/fileId, targetDir, fileName, and totalChunks are required.' });
    }
    const result = await uploadEngine.assembleChunks(uploadId, targetDir, fileName, parseInt(totalChunks, 10));
    res.json(result);
  } catch (err) {
    console.error('[UPLOAD ASSEMBLE ERROR]', err);
    res.status(500).json({ error: err.message });
  }
};

router.post('/upload/complete', handleAssemble);
router.post('/upload/assemble', handleAssemble);

router.post('/upload/cancel', async (req, res) => {
  try {
    const uploadId = req.body.uploadId || req.body.fileId;
    if (!uploadId) return res.status(400).json({ error: 'uploadId or fileId is required.' });
    await uploadEngine.cancelUpload(uploadId);
    res.json({ success: true });
  } catch (err) {
    console.error('[UPLOAD CANCEL ERROR]', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
