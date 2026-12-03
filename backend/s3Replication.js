const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');
const auditLogger = require('./auditLogger');
const backupCrypto = require('./backupCrypto');

const dbPath = process.env.METRICS_DB_PATH || path.join(__dirname, 'metrics.db');
let db = new DatabaseSync(dbPath);

let selectRawConfigStmt;
let upsertConfigStmt;

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

function initDb(databaseInstance) {
  if (databaseInstance) {
    db = databaseInstance;
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS s3_configs (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      endpoint TEXT,
      region TEXT NOT NULL,
      bucket TEXT NOT NULL,
      access_key TEXT NOT NULL,
      secret_key TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 0,
      prefix TEXT DEFAULT '',
      force_path_style INTEGER NOT NULL DEFAULT 0
    );
  `);

  // Idempotent migrations for existing installations
  try { db.exec(`ALTER TABLE s3_configs ADD COLUMN prefix TEXT DEFAULT '';`); } catch {}
  try { db.exec(`ALTER TABLE s3_configs ADD COLUMN force_path_style INTEGER NOT NULL DEFAULT 0;`); } catch {}

  selectRawConfigStmt = db.prepare(`
    SELECT * FROM s3_configs ORDER BY rowid DESC LIMIT 1
  `);

  upsertConfigStmt = db.prepare(`
    INSERT OR REPLACE INTO s3_configs (
      id, provider, endpoint, region, bucket, access_key, secret_key, active, prefix, force_path_style
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
}

initDb();

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function encodeS3Component(str) {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
  );
}

function encodeS3Path(key) {
  if (!key) return '';
  return key
    .split('/')
    .map((seg) => encodeS3Component(seg))
    .join('/');
}

function normalizePrefix(prefix) {
  if (!prefix || typeof prefix !== 'string') return '';
  const cleaned = prefix.trim().replace(/^\/+/, '').replace(/\/+$/, '');
  return cleaned ? `${cleaned}/` : '';
}

function buildObjectKey(filename, prefix = '') {
  const safeName = path.basename(String(filename || ''));
  return `${normalizePrefix(prefix)}${safeName}`;
}

function isIpOrLocalEndpoint(endpoint) {
  if (!endpoint || typeof endpoint !== 'string') return false;
  try {
    const normalized = /^https?:\/\//i.test(endpoint.trim()) ? endpoint.trim() : `https://${endpoint.trim()}`;
    const { hostname } = new URL(normalized);
    return hostname === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.startsWith('[');
  } catch {
    return false;
  }
}

function resolveForcePathStyle(config) {
  if (config.force_path_style !== undefined && config.force_path_style !== null) {
    return Boolean(config.force_path_style);
  }
  if (config.forcePathStyle !== undefined && config.forcePathStyle !== null) {
    return Boolean(config.forcePathStyle);
  }
  if (config.provider === 'minio' || config.provider === 'custom') return true;
  if (isIpOrLocalEndpoint(config.endpoint)) return true;
  return false;
}

/**
 * Construct S3 request URL supporting both path-style and virtual-hosted-style addressing
 */
function buildS3RequestUrl(config, key = '', queryParams = {}) {
  const region = (config.region || 'us-east-1').trim() || 'us-east-1';
  const bucket = (config.bucket || '').trim();
  if (!bucket) throw new Error('S3 bucket name is required.');

  let baseEndpoint = (config.endpoint || '').trim();
  if (baseEndpoint) {
    if (!/^https?:\/\//i.test(baseEndpoint)) {
      baseEndpoint = `https://${baseEndpoint}`;
    }
    baseEndpoint = baseEndpoint.replace(/\/+$/, '');
  } else {
    baseEndpoint = `https://s3.${region}.amazonaws.com`;
  }

  const parsed = new URL(baseEndpoint);
  const usePathStyle = resolveForcePathStyle(config);
  const cleanKey = String(key || '').replace(/^\/+/, '');
  const basePath = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : '';

  let host;
  let hostname;
  let canonicalUri;

  if (usePathStyle) {
    host = parsed.host;
    hostname = parsed.hostname;
    canonicalUri = `${basePath}/${encodeS3Component(bucket)}${cleanKey ? '/' + encodeS3Path(cleanKey) : ''}`;
  } else {
    hostname = `${bucket}.${parsed.hostname}`;
    host = parsed.port ? `${hostname}:${parsed.port}` : hostname;
    canonicalUri = `${basePath}/${cleanKey ? encodeS3Path(cleanKey) : ''}`;
  }

  // Canonical query string sorted lexicographically by encoded key then value
  const queryEntries = Object.entries(queryParams || {})
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => [encodeS3Component(String(k)), encodeS3Component(String(v))])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));

  const canonicalQueryString = queryEntries.map(([k, v]) => `${k}=${v}`).join('&');
  const pathWithQuery = canonicalQueryString ? `${canonicalUri}?${canonicalQueryString}` : canonicalUri;
  const fullUrl = `${parsed.protocol}//${host}${pathWithQuery}`;

  return {
    url: fullUrl,
    protocol: parsed.protocol,
    hostname,
    port: parsed.port ? Number(parsed.port) : (parsed.protocol === 'http:' ? 80 : 443),
    host,
    canonicalUri,
    canonicalQueryString,
    pathWithQuery,
    usePathStyle
  };
}

/**
 * Pure Node.js 22 AWS Signature Version 4 request signer
 */
function signS3Request({
  method,
  config,
  key = '',
  queryParams = {},
  extraHeaders = {},
  payloadHash = EMPTY_SHA256,
  now = new Date()
}) {
  const region = (config.region || 'us-east-1').trim() || 'us-east-1';
  const accessKey = (config.access_key || config.accessKey || '').trim();
  const secretKey = (config.secret_key || config.secretKey || '').trim();

  if (!accessKey || !secretKey) {
    throw new Error('Incomplete S3 credentials (access key and secret key required).');
  }

  const target = buildS3RequestUrl(config, key, queryParams);

  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, ''); // YYYYMMDDTHHMMSSZ
  const dateStamp = iso.slice(0, 8); // YYYYMMDD
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;

  const headersToSign = {
    host: target.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': iso
  };

  for (const [k, v] of Object.entries(extraHeaders || {})) {
    if (v !== undefined && v !== null) {
      headersToSign[k.toLowerCase()] = String(v).trim();
    }
  }

  const sortedHeaderKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${headersToSign[k]}\n`).join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const canonicalRequest = [
    method.toUpperCase(),
    target.canonicalUri,
    target.canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    iso,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const requestHeaders = {
    Host: target.host,
    'X-Amz-Date': iso,
    'X-Amz-Content-Sha256': payloadHash,
    Authorization: authorization
  };

  for (const [k, v] of Object.entries(extraHeaders || {})) {
    if (v !== undefined && v !== null) {
      requestHeaders[k] = String(v);
    }
  }

  return {
    target,
    headers: requestHeaders,
    authorization,
    amzDate: iso,
    canonicalRequest,
    stringToSign,
    signature
  };
}

/**
 * Decode basic XML entities from S3 ListObjectsV2 responses
 */
function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractXmlErrorMessage(xmlBody, statusCode) {
  const codeMatch = xmlBody.match(/<Code>([^<]+)<\/Code>/i);
  const msgMatch = xmlBody.match(/<Message>([^<]+)<\/Message>/i);
  if (codeMatch || msgMatch) {
    const code = codeMatch ? decodeXmlEntities(codeMatch[1]) : `HTTP_${statusCode}`;
    const msg = msgMatch ? decodeXmlEntities(msgMatch[1]) : '';
    return msg ? `${code}: ${msg}` : code;
  }
  return `HTTP ${statusCode}${xmlBody ? `: ${xmlBody.slice(0, 200)}` : ''}`;
}

/**
 * Parse S3 ListObjectsV2 XML body into structured object list
 */
function parseListObjectsXml(xmlBody) {
  const results = [];
  const blockRegex = /<Contents>([\s\S]*?)<\/Contents>/gi;
  let match;
  while ((match = blockRegex.exec(xmlBody)) !== null) {
    const block = match[1];
    const keyMatch = block.match(/<Key>([\s\S]*?)<\/Key>/i);
    const sizeMatch = block.match(/<Size>(\d+)<\/Size>/i);
    const lmMatch = block.match(/<LastModified>([^<]+)<\/LastModified>/i);
    const etagMatch = block.match(/<ETag>([^<]+)<\/ETag>/i);

    if (!keyMatch) continue;
    const key = decodeXmlEntities(keyMatch[1]);
    const filename = path.basename(key);
    results.push({
      key,
      filename,
      size: sizeMatch ? Number(sizeMatch[1]) : 0,
      lastModified: lmMatch ? lmMatch[1].trim() : null,
      etag: etagMatch ? decodeXmlEntities(etagMatch[1]).replace(/^"|"$/g, '') : null
    });
  }
  return results;
}

/**
 * Low-level native http/https S3 transport with optional upload/download streaming
 */
function executeS3Http({
  method,
  config,
  key = '',
  queryParams = {},
  extraHeaders = {},
  payloadHash = EMPTY_SHA256,
  bodyStream = null,
  downloadToPath = null,
  timeoutMs = 30000
}) {
  return new Promise((resolve, reject) => {
    let signed;
    try {
      signed = signS3Request({ method, config, key, queryParams, extraHeaders, payloadHash });
    } catch (err) {
      return reject(err);
    }

    const transport = signed.target.protocol === 'http:' ? http : https;
    const req = transport.request(
      {
        protocol: signed.target.protocol,
        hostname: signed.target.hostname,
        port: signed.target.port,
        path: signed.target.pathWithQuery,
        method: method.toUpperCase(),
        headers: signed.headers,
        timeout: timeoutMs
      },
      (res) => {
        if (downloadToPath && res.statusCode >= 200 && res.statusCode < 300) {
          const writeStream = fs.createWriteStream(downloadToPath, { mode: 0o600 });
          let bytesWritten = 0;

          res.on('data', (chunk) => {
            bytesWritten += chunk.length;
          });

          writeStream.on('error', (err) => {
            res.destroy();
            reject(new Error(`Failed writing downloaded S3 object: ${err.message}`));
          });

          res.on('error', (err) => {
            writeStream.destroy();
            reject(new Error(`Stream interrupted during S3 download: ${err.message}`));
          });

          writeStream.on('finish', () => {
            resolve({
              statusCode: res.statusCode,
              headers: res.headers,
              bytesWritten
            });
          });

          res.pipe(writeStream);
          return;
        }

        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          if (body.length < 2 * 1024 * 1024) {
            body += chunk;
          }
        });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ statusCode: res.statusCode, headers: res.headers, body });
          } else {
            const err = new Error(extractXmlErrorMessage(body, res.statusCode));
            err.statusCode = res.statusCode;
            reject(err);
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`S3 request timed out after ${Math.round(timeoutMs / 1000)}s`));
    });

    req.on('error', (err) => {
      if (bodyStream && typeof bodyStream.destroy === 'function') {
        try { bodyStream.destroy(); } catch {}
      }
      reject(err);
    });

    if (bodyStream) {
      bodyStream.on('error', (err) => {
        req.destroy(err);
      });
      bodyStream.pipe(req);
    } else {
      req.end();
    }
  });
}

/**
 * Get S3 config with masked secret key for UI display
 */
function getS3Config() {
  const row = selectRawConfigStmt.get();
  if (!row) {
    return {
      configured: false,
      provider: 'r2',
      endpoint: '',
      region: 'auto',
      bucket: '',
      accessKey: '',
      secretKey: '',
      prefix: '',
      forcePathStyle: false,
      active: false
    };
  }
  return {
    configured: true,
    id: row.id,
    provider: row.provider,
    endpoint: row.endpoint || '',
    region: row.region,
    bucket: row.bucket,
    accessKey: row.access_key,
    secretKey: backupCrypto.maskSecret(row.secret_key),
    prefix: row.prefix || '',
    forcePathStyle: Boolean(row.force_path_style),
    active: Boolean(row.active)
  };
}

/**
 * Get decrypted raw S3 config for operational use (transparently decrypts enc:v1: or legacy plaintext)
 */
function getRawS3Config() {
  const row = selectRawConfigStmt.get();
  if (!row) return null;
  return {
    ...row,
    secret_key: backupCrypto.decryptSecret(row.secret_key),
    prefix: row.prefix || '',
    force_path_style: Boolean(row.force_path_style)
  };
}

function isS3Active() {
  const cfg = getRawS3Config();
  return Boolean(cfg && cfg.active && cfg.bucket && cfg.access_key && cfg.secret_key);
}

/**
 * Save / update S3 configuration (encrypts secret_key at rest with AES-256-GCM)
 */
function saveS3Config({ provider, endpoint, region, bucket, accessKey, secretKey, prefix, forcePathStyle, active }) {
  if (!bucket || typeof bucket !== 'string') {
    throw new Error('S3 Bucket name is required.');
  }
  if (!accessKey || typeof accessKey !== 'string') {
    throw new Error('S3 Access Key ID is required.');
  }

  const existing = selectRawConfigStmt.get();
  let finalSecretPlain = secretKey;

  if (!finalSecretPlain || String(finalSecretPlain).startsWith('••••')) {
    if (existing && existing.secret_key) {
      finalSecretPlain = backupCrypto.decryptSecret(existing.secret_key);
    } else {
      throw new Error('S3 Secret Access Key is required.');
    }
  }

  const encryptedSecret = backupCrypto.encryptSecret(String(finalSecretPlain).trim());
  const id = existing?.id || 'default_s3';
  const numericActive = active ? 1 : 0;
  const resolvedProvider = provider || 'r2';
  const resolvedEndpoint = (endpoint || '').trim();
  const resolvedForcePathStyle =
    forcePathStyle !== undefined && forcePathStyle !== null
      ? (forcePathStyle ? 1 : 0)
      : (resolvedProvider === 'minio' || resolvedProvider === 'custom' || isIpOrLocalEndpoint(resolvedEndpoint) ? 1 : 0);

  upsertConfigStmt.run(
    id,
    resolvedProvider,
    resolvedEndpoint,
    (region || 'auto').trim(),
    bucket.trim(),
    accessKey.trim(),
    encryptedSecret,
    numericActive,
    normalizePrefix(prefix || ''),
    resolvedForcePathStyle
  );

  return getS3Config();
}

/**
 * Resolve config for operations (accepts optional unsaved UI form override)
 */
function resolveOperationalConfig(customConfig = null) {
  const stored = getRawS3Config();
  if (!customConfig) return stored;

  let secret = customConfig.secretKey ?? customConfig.secret_key ?? '';
  if (!secret || String(secret).startsWith('••••')) {
    secret = stored?.secret_key || '';
  }

  const endpoint = customConfig.endpoint !== undefined ? customConfig.endpoint : (stored?.endpoint || '');
  const provider = customConfig.provider || stored?.provider || 'r2';

  return {
    provider,
    endpoint,
    region: customConfig.region || stored?.region || 'auto',
    bucket: customConfig.bucket || stored?.bucket || '',
    access_key: customConfig.accessKey ?? customConfig.access_key ?? stored?.access_key ?? '',
    secret_key: secret,
    prefix: customConfig.prefix !== undefined ? normalizePrefix(customConfig.prefix) : (stored?.prefix || ''),
    force_path_style:
      customConfig.forcePathStyle !== undefined
        ? Boolean(customConfig.forcePathStyle)
        : customConfig.force_path_style !== undefined
        ? Boolean(customConfig.force_path_style)
        : resolveForcePathStyle({ provider, endpoint })
  };
}

/**
 * Test connectivity and credentials with S3-compatible bucket via ListObjectsV2 (MaxKeys=1)
 */
async function testS3Connection(customConfig = null) {
  const config = resolveOperationalConfig(customConfig);
  if (!config || !config.bucket || !config.access_key || !config.secret_key) {
    throw new Error('Incomplete S3 credentials.');
  }

  try {
    const queryParams = { 'list-type': '2', 'max-keys': '1' };
    if (config.prefix) queryParams.prefix = config.prefix;

    await module.exports._executeS3Http({
      method: 'GET',
      config,
      key: '',
      queryParams,
      payloadHash: EMPTY_SHA256,
      timeoutMs: 15000
    });

    return {
      success: true,
      message: `Successfully authenticated with bucket '${config.bucket}'${config.prefix ? ` (prefix: ${config.prefix})` : ''}.`
    };
  } catch (err) {
    throw new Error(`S3 connection test failed: ${err.message}`);
  }
}

/**
 * Stream local backup archive to S3 via native SigV4 PUT (UNSIGNED-PAYLOAD, zero-memory buffering)
 */
async function uploadToS3(filePath, options = {}) {
  const config = getRawS3Config();
  if (!config || (!config.active && !options.force)) {
    return { uploaded: false, reason: 's3_replication_disabled' };
  }

  if (!config.bucket || !config.access_key || !config.secret_key) {
    throw new Error('S3 configuration is incomplete.');
  }

  if (!fs.existsSync(filePath)) {
    throw new Error(`Backup file does not exist for upload: ${filePath}`);
  }

  const filename = path.basename(filePath);
  const objectKey = buildObjectKey(filename, config.prefix);
  const stats = fs.statSync(filePath);
  const fileStream = fs.createReadStream(filePath);

  try {
    await module.exports._executeS3Http({
      method: 'PUT',
      config,
      key: objectKey,
      extraHeaders: {
        'Content-Length': String(stats.size),
        'Content-Type': 'application/octet-stream'
      },
      payloadHash: 'UNSIGNED-PAYLOAD',
      bodyStream: fileStream,
      timeoutMs: 15 * 60 * 1000
    });

    const syncedAt = new Date().toISOString();

    auditLogger.logEvent({
      action: 'BACKUP_S3_UPLOAD_SUCCESS',
      user: options.user || 'system_backup_engine',
      ip: options.ip || '127.0.0.1',
      targetResource: filename,
      payload: {
        bucket: config.bucket,
        key: objectKey,
        provider: config.provider,
        sizeBytes: stats.size
      }
    });

    return {
      uploaded: true,
      filename,
      key: objectKey,
      bucket: config.bucket,
      sizeBytes: stats.size,
      syncedAt
    };
  } catch (err) {
    console.error(`[S3Replication] Failed to upload ${filename} to S3 bucket ${config.bucket}:`, err.message);

    auditLogger.logEvent({
      action: 'BACKUP_S3_UPLOAD_FAILED',
      user: options.user || 'system_backup_engine',
      ip: options.ip || '127.0.0.1',
      targetResource: filename,
      payload: {
        bucket: config.bucket,
        key: objectKey,
        error: err.message
      }
    });

    throw err;
  }
}

/**
 * List remote backup archives (.tar.zst.enc / .tar.zst) in the configured S3 bucket/prefix
 */
async function listRemoteObjects(customConfig = null) {
  const config = resolveOperationalConfig(customConfig);
  if (!config || !config.bucket || !config.access_key || !config.secret_key) {
    throw new Error('S3 object storage is not configured.');
  }

  const queryParams = { 'list-type': '2', 'max-keys': '500' };
  if (config.prefix) queryParams.prefix = config.prefix;

  const res = await module.exports._executeS3Http({
    method: 'GET',
    config,
    key: '',
    queryParams,
    payloadHash: EMPTY_SHA256,
    timeoutMs: 20000
  });

  const allObjects = parseListObjectsXml(res.body || '');
  return allObjects
    .filter((obj) => obj.filename.endsWith('.tar.zst.enc') || obj.filename.endsWith('.tar.zst'))
    .sort((a, b) => {
      const ta = a.lastModified ? new Date(a.lastModified).getTime() : 0;
      const tb = b.lastModified ? new Date(b.lastModified).getTime() : 0;
      return tb - ta;
    });
}

/**
 * Stream a remote S3 archive object down to local disk safely (atomic .part rename)
 */
async function downloadFromS3(objectKey, destDir) {
  const config = getRawS3Config();
  if (!config || !config.bucket || !config.access_key || !config.secret_key) {
    throw new Error('S3 object storage is not configured.');
  }

  if (!objectKey || typeof objectKey !== 'string' || objectKey.includes('\0') || objectKey.includes('..')) {
    const err = new Error('Invalid remote S3 object key.');
    err.status = 400;
    throw err;
  }

  const filename = path.basename(objectKey);
  if (!filename.endsWith('.tar.zst.enc') && !filename.endsWith('.tar.zst')) {
    const err = new Error('Only NexusControl backup archives (.tar.zst.enc / .tar.zst) can be pulled.');
    err.status = 400;
    throw err;
  }

  const finalPath = path.join(destDir, filename);
  const partPath = `${finalPath}.${Date.now()}.part`;

  try {
    const res = await module.exports._executeS3Http({
      method: 'GET',
      config,
      key: objectKey,
      payloadHash: EMPTY_SHA256,
      downloadToPath: partPath,
      timeoutMs: 15 * 60 * 1000
    });

    fs.renameSync(partPath, finalPath);
    const stat = fs.statSync(finalPath);

    return {
      success: true,
      key: objectKey,
      filename,
      filePath: finalPath,
      sizeBytes: stat.size || res.bytesWritten
    };
  } catch (err) {
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {}
    throw err;
  }
}

/**
 * Delete a remote S3 object by key
 */
async function deleteFromS3(objectKey) {
  const config = getRawS3Config();
  if (!config || !config.bucket || !config.access_key || !config.secret_key) {
    throw new Error('S3 object storage is not configured.');
  }

  if (!objectKey || typeof objectKey !== 'string' || objectKey.includes('\0') || objectKey.includes('..')) {
    const err = new Error('Invalid remote S3 object key.');
    err.status = 400;
    throw err;
  }

  await module.exports._executeS3Http({
    method: 'DELETE',
    config,
    key: objectKey,
    payloadHash: EMPTY_SHA256,
    timeoutMs: 20000
  });

  return {
    success: true,
    bucket: config.bucket,
    key: objectKey
  };
}

module.exports = {
  initDb,
  getS3Config,
  getRawS3Config,
  isS3Active,
  saveS3Config,
  testS3Connection,
  uploadToS3,
  listRemoteObjects,
  downloadFromS3,
  deleteFromS3,
  normalizePrefix,
  buildObjectKey,
  buildS3RequestUrl,
  signS3Request,
  parseListObjectsXml,
  _executeS3Http: executeS3Http,
  _getDb: () => db
};
