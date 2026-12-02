const request = require('supertest');
const path = require('node:path');
const fs = require('node:fs');
const { app } = require('../server');

describe('Files Manager & Path Traversal Guardrails', () => {
  const authHeader = { Authorization: 'Bearer test-token' };
  const sandboxedDir = path.join('/tmp', 'nexus_test');

  beforeAll(() => {
    if (!fs.existsSync(sandboxedDir)) {
      fs.mkdirSync(sandboxedDir, { recursive: true });
    }
  });

  afterAll(() => {
    try {
      if (fs.existsSync(sandboxedDir)) {
        fs.rmSync(sandboxedDir, { recursive: true, force: true });
      }
    } catch {}
  });

  test('Strictly rejects relative directory traversal attempts with HTTP 403', async () => {
    const res = await request(app)
      .get('/api/files/read')
      .query({ path: '../../../etc/shadow' })
      .set(authHeader);

    expect(res.status).toBe(403);
    expect(res.body.error).toContain('Path traversal forbidden');
  });

  test('Strictly blocks direct access to protected system authentication files with HTTP 403', async () => {
    const res = await request(app)
      .get('/api/files/read')
      .query({ path: '/etc/shadow' })
      .set(authHeader);

    expect(res.status).toBe(403);
    expect(res.body.error).toContain('Access to system authentication files is strictly forbidden');
  });

  test('Rejects null byte injection in paths with HTTP 400', async () => {
    const res = await request(app)
      .get('/api/files/read')
      .query({ path: '/tmp/nexus_test/file.txt\0.js' })
      .set(authHeader);

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Null byte injection detected');
  });

  test('Lifecycle within sandboxed directory: create, write, read, and delete', async () => {
    const testFileName = 'sandbox_test.txt';
    const testFilePath = path.join(sandboxedDir, testFileName);

    // 1. Create file
    const createRes = await request(app)
      .post('/api/files/create')
      .set(authHeader)
      .send({ path: sandboxedDir, name: testFileName });

    expect(createRes.status).toBe(200);
    expect(fs.existsSync(testFilePath)).toBe(true);

    // 2. Write file
    const writeRes = await request(app)
      .post('/api/files/save')
      .set(authHeader)
      .send({ path: testFilePath, content: 'Sandboxed Test Content 123' });

    expect(writeRes.status).toBe(200);
    expect(writeRes.body.success).toBe(true);

    // 3. Read file
    const readRes = await request(app)
      .get('/api/files/read')
      .query({ path: testFilePath })
      .set(authHeader);

    expect(readRes.status).toBe(200);
    expect(readRes.body.content).toBe('Sandboxed Test Content 123');

    // 4. Permanent Delete
    const deleteRes = await request(app)
      .delete('/api/files')
      .set(authHeader)
      .send({ paths: [testFilePath] });

    expect(deleteRes.status).toBe(200);
    expect(fs.existsSync(testFilePath)).toBe(false);
  });

  describe('File Search API (GET /api/files/search)', () => {
    const searchTestDir = path.join(sandboxedDir, 'search_suite');
    const subDir = path.join(searchTestDir, 'nested_folder');

    beforeAll(() => {
      fs.mkdirSync(subDir, { recursive: true });
      fs.writeFileSync(path.join(searchTestDir, 'alpha_service.conf'), 'PORT=8080\nSECRET_KEY=nexus_alpha\n');
      fs.writeFileSync(path.join(searchTestDir, 'beta_daemon.txt'), 'Lorem ipsum dolor sit amet\nTargetSnippetInsideBeta\n');
      fs.writeFileSync(path.join(subDir, 'gamma_nested_service.log'), '2026-12-01 [INFO] Deep nested log entry\n');
    });

    afterAll(() => {
      try {
        if (fs.existsSync(searchTestDir)) {
          fs.rmSync(searchTestDir, { recursive: true, force: true });
        }
      } catch {}
    });

    test('Rejects missing or empty query with HTTP 400', async () => {
      const res = await request(app)
        .get('/api/files/search')
        .query({ path: searchTestDir, query: '   ' })
        .set(authHeader);

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('query parameter is required');
    });

    test('Rejects path traversal attempts with HTTP 403', async () => {
      const res = await request(app)
        .get('/api/files/search')
        .query({ path: '../../../etc', query: 'hosts' })
        .set(authHeader);

      expect(res.status).toBe(403);
      expect(res.body.error).toContain('Path traversal forbidden');
    });

    test('Rejects null bytes in path or query with HTTP 400', async () => {
      const res = await request(app)
        .get('/api/files/search')
        .query({ path: searchTestDir, query: 'conf\0test' })
        .set(authHeader);

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Null byte injection detected');
    });

    test('Performs case-insensitive filename search (non-recursive)', async () => {
      const res = await request(app)
        .get('/api/files/search')
        .query({ path: searchTestDir, query: 'ALPHA', recursive: 'false' })
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(res.body.items).toBeDefined();
      expect(res.body.items.length).toBe(1);
      expect(res.body.items[0].name).toBe('alpha_service.conf');
    });

    test('Performs recursive search finding items in subdirectories', async () => {
      const res = await request(app)
        .get('/api/files/search')
        .query({ path: searchTestDir, query: 'service', recursive: 'true' })
        .set(authHeader);

      expect(res.status).toBe(200);
      const names = res.body.items.map((i) => i.name);
      expect(names).toContain('alpha_service.conf');
      expect(names).toContain('gamma_nested_service.log');
    });

    test('Performs content search returning line number and snippet', async () => {
      const res = await request(app)
        .get('/api/files/search')
        .query({ path: searchTestDir, query: 'TargetSnippetInsideBeta', content: 'true', recursive: 'true' })
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeGreaterThanOrEqual(1);
      const matched = res.body.items.find((i) => i.name === 'beta_daemon.txt');
      expect(matched).toBeDefined();
      expect(matched.line).toBe(2);
      expect(matched.snippet).toContain('TargetSnippetInsideBeta');
    });
  });

  describe('Move Conflict Check & Batch Move API', () => {
    const moveTestDir = path.join(sandboxedDir, 'move_suite');
    const folderA = path.join(moveTestDir, 'folderA');
    const folderB = path.join(moveTestDir, 'folderB');

    beforeEach(() => {
      try {
        if (fs.existsSync(moveTestDir)) fs.rmSync(moveTestDir, { recursive: true, force: true });
      } catch {}
      fs.mkdirSync(folderA, { recursive: true });
      fs.mkdirSync(folderB, { recursive: true });
      fs.writeFileSync(path.join(folderA, 'document.txt'), 'Original FolderA Content');
      fs.writeFileSync(path.join(folderB, 'document.txt'), 'Existing FolderB Content');
      fs.writeFileSync(path.join(folderA, 'unique.txt'), 'Unique Content');
    });

    afterAll(() => {
      try {
        if (fs.existsSync(moveTestDir)) fs.rmSync(moveTestDir, { recursive: true, force: true });
      } catch {}
    });

    test('POST /api/files/move/check flags conflicts and invalid moves (self-drop & descendant)', async () => {
      const res = await request(app)
        .post('/api/files/move/check')
        .set(authHeader)
        .send({
          sources: [
            path.join(folderA, 'document.txt'),
            path.join(folderA, 'unique.txt'),
            folderA // moving folderA into folderB is valid, but folderA into folderA/child is invalid
          ],
          destination: folderB
        });

      expect(res.status).toBe(200);
      expect(res.body.conflicts).toContain('document.txt');
      expect(res.body.invalidMoves).toEqual([]);

      // Test self-drop (moving document.txt to folderA itself)
      const selfDropRes = await request(app)
        .post('/api/files/move/check')
        .set(authHeader)
        .send({
          sources: [path.join(folderA, 'document.txt')],
          destination: folderA
        });
      expect(selfDropRes.status).toBe(200);
      expect(selfDropRes.body.invalidMoves).toContain(path.join(folderA, 'document.txt'));

      // Test moving folder into its descendant
      const nestedInA = path.join(folderA, 'nested');
      fs.mkdirSync(nestedInA, { recursive: true });
      const descendantRes = await request(app)
        .post('/api/files/move/check')
        .set(authHeader)
        .send({
          sources: [folderA],
          destination: nestedInA
        });
      expect(descendantRes.status).toBe(200);
      expect(descendantRes.body.invalidMoves).toContain(folderA);
    });

    test('POST /api/files/move executes move with conflictStrategy: overwrite', async () => {
      const srcDoc = path.join(folderA, 'document.txt');
      const destDoc = path.join(folderB, 'document.txt');

      const res = await request(app)
        .post('/api/files/move')
        .set(authHeader)
        .send({
          sources: [srcDoc],
          destination: folderB,
          conflictStrategy: 'overwrite'
        });

      expect(res.status).toBe(200);
      expect(fs.existsSync(srcDoc)).toBe(false);
      expect(fs.existsSync(destDoc)).toBe(true);
      expect(fs.readFileSync(destDoc, 'utf8')).toBe('Original FolderA Content');
    });

    test('POST /api/files/move executes move with conflictStrategy: skip', async () => {
      const srcDoc = path.join(folderA, 'document.txt');
      const destDoc = path.join(folderB, 'document.txt');

      const res = await request(app)
        .post('/api/files/move')
        .set(authHeader)
        .send({
          sources: [srcDoc],
          destination: folderB,
          conflictStrategy: 'skip'
        });

      expect(res.status).toBe(200);
      // Source should remain because it was skipped
      expect(fs.existsSync(srcDoc)).toBe(true);
      // Destination should keep original FolderB content
      expect(fs.readFileSync(destDoc, 'utf8')).toBe('Existing FolderB Content');
    });

    test('POST /api/files/move executes move with conflictStrategy: rename (keepBoth)', async () => {
      const srcDoc = path.join(folderA, 'document.txt');
      const destDoc = path.join(folderB, 'document.txt');
      const renamedDoc = path.join(folderB, 'document (1).txt');

      const res = await request(app)
        .post('/api/files/move')
        .set(authHeader)
        .send({
          sources: [srcDoc],
          destination: folderB,
          conflictStrategy: 'rename'
        });

      expect(res.status).toBe(200);
      expect(fs.existsSync(srcDoc)).toBe(false);
      expect(fs.existsSync(destDoc)).toBe(true);
      expect(fs.existsSync(renamedDoc)).toBe(true);
      expect(fs.readFileSync(renamedDoc, 'utf8')).toBe('Original FolderA Content');
      expect(fs.readFileSync(destDoc, 'utf8')).toBe('Existing FolderB Content');
    });

    test('POST /api/files/move rejects moving a folder into its own descendant with HTTP 400', async () => {
      const nestedInA = path.join(folderA, 'nested_child');
      fs.mkdirSync(nestedInA, { recursive: true });

      const res = await request(app)
        .post('/api/files/move')
        .set(authHeader)
        .send({
          sources: [folderA],
          destination: nestedInA,
          conflictStrategy: 'overwrite'
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Cannot move');
    });
  });

  describe('File Stat Details, Batch Chmod & Batch Download APIs', () => {
    const statTestDir = path.join(sandboxedDir, 'stat_suite');
    const sampleFile = path.join(statTestDir, 'sample.txt');
    const secondFile = path.join(statTestDir, 'second.txt');
    const sampleLink = path.join(statTestDir, 'sample_link');

    beforeAll(() => {
      fs.mkdirSync(statTestDir, { recursive: true });
      fs.writeFileSync(sampleFile, 'Hello NexusControl Stat!', { mode: 0o644 });
      fs.writeFileSync(secondFile, 'Second file contents', { mode: 0o644 });
      try {
        fs.symlinkSync(sampleFile, sampleLink);
      } catch {}
    });

    afterAll(() => {
      try {
        if (fs.existsSync(statTestDir)) {
          fs.rmSync(statTestDir, { recursive: true, force: true });
        }
      } catch {}
    });

    test('GET /api/files/stat returns detailed metadata for a regular file', async () => {
      const res = await request(app)
        .get('/api/files/stat')
        .query({ path: sampleFile })
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(res.body.name).toBe('sample.txt');
      expect(res.body.path).toBe(sampleFile);
      expect(res.body.type).toBe('File');
      expect(res.body.isFile).toBe(true);
      expect(res.body.isDirectory).toBe(false);
      expect(res.body.isSymbolicLink).toBe(false);
      expect(res.body.size).toBe(Buffer.byteLength('Hello NexusControl Stat!'));
      expect(res.body.octalMode).toBe('0644');
      expect(res.body.permissions).toMatch(/^-rw-r--r--$/);
      expect(typeof res.body.uid).toBe('number');
      expect(typeof res.body.gid).toBe('number');
      expect(res.body.owner).toBeTruthy();
      expect(res.body.group).toBeTruthy();
      expect(res.body.mtime).toBeTruthy();
      expect(res.body.atime).toBeTruthy();
    });

    test('GET /api/files/stat returns Directory metadata', async () => {
      const res = await request(app)
        .get('/api/files/stat')
        .query({ path: statTestDir })
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(res.body.type).toBe('Directory');
      expect(res.body.isDirectory).toBe(true);
    });

    test('GET /api/files/stat preserves symlink info and target via lstat', async () => {
      const res = await request(app)
        .get('/api/files/stat')
        .query({ path: sampleLink })
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(res.body.type).toBe('Symlink');
      expect(res.body.isSymbolicLink).toBe(true);
      expect(res.body.symlinkTarget).toBe(sampleFile);
    });

    test('GET /api/files/stat rejects traversal with 403 and missing path with 404/400', async () => {
      const resTrav = await request(app)
        .get('/api/files/stat')
        .query({ path: '../../etc/passwd' })
        .set(authHeader);
      expect(resTrav.status).toBe(403);

      const resMissing = await request(app)
        .get('/api/files/stat')
        .query({ path: path.join(statTestDir, 'does_not_exist.txt') })
        .set(authHeader);
      expect(resMissing.status).toBe(404);

      const resBad = await request(app)
        .get('/api/files/stat')
        .set(authHeader);
      expect(resBad.status).toBe(400);
    });

    test('POST /api/files/chmod supports batch paths array', async () => {
      const res = await request(app)
        .post('/api/files/chmod')
        .set(authHeader)
        .send({ paths: [sampleFile, secondFile], mode: '755', recursive: false });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.count).toBe(2);
      expect(fs.statSync(sampleFile).mode & 0o777).toBe(0o755);
      expect(fs.statSync(secondFile).mode & 0o777).toBe(0o755);
    });

    test('POST /api/files/download-batch streams a downloadable archive bundle', async () => {
      const res = await request(app)
        .post('/api/files/download-batch')
        .set(authHeader)
        .send({ paths: [sampleFile, secondFile] });

      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toContain('attachment; filename=');
      expect(
        res.headers['content-type'].includes('application/zip') ||
        res.headers['content-type'].includes('application/gzip')
      ).toBe(true);
      expect(res.body || res.text).toBeTruthy();
    });

    test('GET /api/files/folder-size returns byte count and formatted size for a valid directory', async () => {
      const res = await request(app)
        .get('/api/files/folder-size')
        .query({ path: statTestDir })
        .set(authHeader);

      expect(res.status).toBe(200);
      expect(res.body.path).toBe(statTestDir);
      expect(typeof res.body.bytes).toBe('number');
      expect(res.body.bytes).toBeGreaterThan(0);
      expect(typeof res.body.formatted).toBe('string');
      expect(res.body.formatted).toMatch(/\d+(\.\d+)?\s+(B|KB|MB|GB|TB|PB)/);
    });

    test('GET /api/files/folder-size rejects a non-directory file with HTTP 400', async () => {
      const res = await request(app)
        .get('/api/files/folder-size')
        .query({ path: sampleFile })
        .set(authHeader);

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('not a directory');
    });

    test('GET /api/files/folder-size rejects path traversal with HTTP 403 and missing path with 400/404', async () => {
      const resTrav = await request(app)
        .get('/api/files/folder-size')
        .query({ path: '../../../etc' })
        .set(authHeader);
      expect(resTrav.status).toBe(403);
      expect(resTrav.body.error).toContain('Path traversal forbidden');

      const resMissingParam = await request(app)
        .get('/api/files/folder-size')
        .set(authHeader);
      expect(resMissingParam.status).toBe(400);

      const resNotFound = await request(app)
        .get('/api/files/folder-size')
        .query({ path: path.join(statTestDir, 'missing_folder_xyz') })
        .set(authHeader);
      expect(resNotFound.status).toBe(404);
    });
  });
});
